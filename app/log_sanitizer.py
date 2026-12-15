# -*- coding: utf-8 -*-
"""Privacy-preserving helpers for MarkEase log records.

The log format is meant to be attached to public issue reports, so every
record is passed through :func:`sanitize_record` before it enters the
in-memory ring buffer and again before it is written to disk.

Diagnostics that are useful for bug fixing (event names, versions, error
types/codes, counts, booleans, ports) are kept.  User-identifying data is
removed:

* local paths, document names and Windows/POSIX file paths
* URLs (the scheme is kept, host/path/query/fragment are dropped)
* e-mail addresses and non-loopback IPv4 addresses
* passwords/tokens/cookies embedded in free text
* user-identifying paths inside Python tracebacks and faulthandler dumps
* arbitrary frontend ``context`` values (recursively sanitized)

This module has no third-party dependencies and is safe to import very early
during application start-up.
"""

import ipaddress
import json
import os
import re
import sys
from pathlib import Path


REDACTED = '<redacted>'
PATH_PLACEHOLDER = '<path>'
URL_PLACEHOLDER = '<url>'
EMAIL_PLACEHOLDER = '<email>'
IP_PLACEHOLDER = '<ip>'

MAX_TEXT_LENGTH = 8000
MAX_TRACEBACK_LENGTH = 32000
MAX_KEY_LENGTH = 300


# ---------------------------------------------------------------------------
#  Patterns
# ---------------------------------------------------------------------------
_URL_RE = re.compile(r"\b[A-Za-z][A-Za-z0-9+.-]{1,15}://[^\s<>\"']+")
_WWW_URL_RE = re.compile(r"\bwww\.[^\s<>\"']+")
_EMAIL_RE = re.compile(
    r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")
_IPV4_RE = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")

_AUTH_HEADER_RE = re.compile(
    r"(?i)\b(authorization|proxy-authorization|cookie|set-cookie)"
    r"\s*:\s*[^\r\n]+")
_BEARER_RE = re.compile(r"(?i)\b(Bearer)\s+[A-Za-z0-9._~+/=-]+")
_CREDENTIAL_ASSIGN_RE = re.compile(
    r"(?i)\b(access[_-]?token|refresh[_-]?token|id[_-]?token|token|"
    r"password|passwd|pwd|secret|api[_-]?key|apikey|session[_-]?id|"
    r"sessionid|jwt)\b(\s*[:=]\s*)([^\s,;]+)")

# Quoted paths are matched first so paths containing spaces are removed as
# a whole.  The single/double-quoted variants accept escaped quote characters
# because Python repr() may escape them.
_WIN_PATH_PREFIX = r"(?:[A-Za-z]:[\\/]|\\\\[^\\/\s]+[\\/])"
_WIN_SINGLE_QUOTED_RE = re.compile(
    r"'(?P<path>" + _WIN_PATH_PREFIX + r"(?:\\.|[^'\\])*)'")
_WIN_DOUBLE_QUOTED_RE = re.compile(
    r'"(?P<path>' + _WIN_PATH_PREFIX + r'(?:\\.|[^"\\])*)"')
_POSIX_SINGLE_QUOTED_RE = re.compile(
    r"'(?P<path>/(?:\\.|[^'\\])*)'")
_POSIX_DOUBLE_QUOTED_RE = re.compile(
    r'"(?P<path>/(?:\\.|[^"\\])*)"')

# Unquoted Windows paths may contain spaces.  To avoid leaking the tail of a
# document name, consume the rest of the line rather than stopping at the
# first whitespace.  Quoted paths above are handled without eating the
# surrounding diagnostic text.
_WIN_UNQUOTED_RE = re.compile(
    r"(?<![A-Za-z0-9_])" + _WIN_PATH_PREFIX + r"[^\r\n'\":]*")
_ENV_PATH_RE = re.compile(
    r"(?i)(?:%[A-Za-z0-9_()]+%|\$HOME|\$\{HOME\}|~)[\\/]"
    r"[^\r\n'\":]*")
_POSIX_KNOWN_ROOT_RE = re.compile(
    r"(?<![\w:/<])/(?:Users|home|root|tmp|var|private|Volumes|mnt|media|"
    r"opt|usr|etc|Applications|Library)/[^\r\n'\":]*")
_POSIX_UNQUOTED_RE = re.compile(
    r"(?<![\w:/<])/[^\s'\",;:<>|?*\r\n]+")

_TRACEBACK_FRAME_RE = re.compile(
    r"^(?P<indent>\s*)File \"(?P<path>[^\"]+)\", line (?P<line>\d+)"
    r"(?P<sep>,? in )(?P<func>.*)$")


# ---------------------------------------------------------------------------
#  Keys
# ---------------------------------------------------------------------------
_SENSITIVE_KEY_PARTS = (
    'password', 'passwd', 'pwd', 'token', 'secret', 'api_key', 'apikey',
    'authorization', 'cookie', 'credential', 'private_key', 'access_key',
    'secret_key', 'session_id', 'sessionid', 'jwt', 'bearer',
)
_PATH_KEY_SUFFIXES = (
    '_path', '_file', '_filename', '_dir', '_directory', '_folder',
)
_PATH_KEY_EXACT = {
    'path', 'file', 'filename', 'filepath', 'directory', 'dir', 'folder',
    'root', 'cwd',
}


def _normalize_key(key):
    return str(key).strip().lower().replace('-', '_')


def _is_sensitive_key(key):
    if key is None:
        return False
    key = _normalize_key(key)
    if key in _SENSITIVE_KEY_PARTS:
        return True
    for part in _SENSITIVE_KEY_PARTS:
        if key.startswith(part + '_') or key.endswith('_' + part):
            return True
        if ('_' + part + '_') in key:
            return True
    return False


def _is_path_key(key):
    if key is None:
        return False
    key = _normalize_key(key)
    if key in _PATH_KEY_EXACT:
        return True
    return key.endswith(_PATH_KEY_SUFFIXES)


# ---------------------------------------------------------------------------
#  Path / URL helpers
# ---------------------------------------------------------------------------
def _is_placeholder(value):
    return (isinstance(value, str) and value.startswith('<')
            and value.endswith('>'))


def _file_extension(path_text):
    text = str(path_text).replace('\\', '/').rstrip('/')
    name = text.rsplit('/', 1)[-1]
    if not name or name.startswith('.'):
        return ''
    ext = os.path.splitext(name)[1].lower()
    if re.fullmatch(r'\.[a-z0-9]{1,8}', ext):
        return ext
    return ''


def _path_marker(path_text):
    raw = '' if path_text is None else str(path_text)
    if not raw.strip():
        return ''
    if _is_placeholder(raw):
        return raw
    ext = _file_extension(raw)
    if ext:
        return '<path:ext=%s>' % ext
    return PATH_PLACEHOLDER


def _url_scheme(url):
    raw = url.strip()
    if '://' not in raw:
        return ''
    scheme = raw.split('://', 1)[0].lower()
    if re.fullmatch(r'[a-z][a-z0-9+.-]{1,15}', scheme):
        return scheme
    return ''


def _redact_url_match(match):
    raw = match.group(0)
    suffix = ''
    while raw and raw[-1] in '.,;:!?)]}':
        suffix = raw[-1] + suffix
        raw = raw[:-1]
    scheme = _url_scheme(raw)
    if scheme:
        return '<url:%s>%s' % (scheme, suffix)
    return URL_PLACEHOLDER + suffix


def _redact_quoted_path(match, quote):
    return quote + _path_marker(match.group('path')) + quote


def _redact_free_path(match):
    return _path_marker(match.group(0))


def _safe_ipv4(match):
    raw = match.group(0)
    try:
        ip = ipaddress.ip_address(raw)
    except ValueError:
        return raw
    if ip.is_loopback or ip.is_unspecified:
        return raw
    # Keep public addresses (and four-part version strings).  LAN, link-local
    # and other non-global addresses can identify the user's environment.
    if ip.is_global:
        return raw
    return IP_PLACEHOLDER


def _truncate(text, max_length):
    if max_length and len(text) > max_length:
        return text[:max_length] + '…<truncated>'
    return text


# ---------------------------------------------------------------------------
#  Source paths used in tracebacks
# ---------------------------------------------------------------------------
def _app_root():
    try:
        return Path(__file__).resolve().parent.parent
    except Exception:
        return None


def _python_prefixes():
    prefixes = []
    seen = set()
    for value in (
            getattr(sys, 'prefix', None),
            getattr(sys, 'base_prefix', None),
            getattr(sys, 'exec_prefix', None),
            getattr(sys, 'base_exec_prefix', None)):
        if not value:
            continue
        try:
            p = Path(value).resolve(strict=False)
        except Exception:
            continue
        key = os.path.normcase(str(p))
        if key not in seen:
            seen.add(key)
            prefixes.append(p)
    return prefixes


def _safe_source_path(filename):
    """Return a non-identifying label for a code file in a traceback."""
    if not filename:
        return '<unknown>'
    text = str(filename)
    if text.startswith('<') and text.endswith('>'):
        return text
    try:
        p = Path(text)
        if not p.is_absolute():
            p = Path.cwd() / p
        p = p.resolve(strict=False)
    except Exception:
        return PATH_PLACEHOLDER

    root = _app_root()
    if root is not None:
        try:
            rel = p.relative_to(root)
            rel_text = rel.as_posix()
            if rel_text and rel_text != '.':
                return rel_text
        except Exception:
            pass

    # Packages installed in a virtualenv or user site-packages: keep the
    # package/module portion, not the prefix containing the user's name.
    parts = p.parts
    for marker in ('site-packages', 'dist-packages'):
        for index, part in enumerate(parts):
            if part.lower() == marker:
                rel_text = '/'.join(parts[index + 1:])
                if rel_text:
                    return rel_text

    for prefix in _python_prefixes():
        try:
            rel = p.relative_to(prefix)
            rel_text = rel.as_posix()
            if rel_text and rel_text != '.':
                return rel_text
        except Exception:
            pass

    return PATH_PLACEHOLDER


def _redact_frame(match):
    safe_path = _safe_source_path(match.group('path'))
    func = sanitize_text(match.group('func'), max_length=500) or '<frame>'
    return '%sFile "%s", line %s%s%s' % (
        match.group('indent'), safe_path, match.group('line'),
        match.group('sep'), func)


# ---------------------------------------------------------------------------
#  Text sanitization
# ---------------------------------------------------------------------------
def sanitize_text(value, max_length=MAX_TEXT_LENGTH):
    """Return *value* with paths, URLs and credentials removed."""
    if value is None:
        return ''
    if not isinstance(value, str):
        try:
            value = str(value)
        except Exception:
            return REDACTED
    text = value

    text = _URL_RE.sub(_redact_url_match, text)
    text = _WWW_URL_RE.sub(URL_PLACEHOLDER, text)

    text = _WIN_SINGLE_QUOTED_RE.sub(
        lambda m: _redact_quoted_path(m, "'"), text)
    text = _WIN_DOUBLE_QUOTED_RE.sub(
        lambda m: _redact_quoted_path(m, '"'), text)
    text = _POSIX_SINGLE_QUOTED_RE.sub(
        lambda m: _redact_quoted_path(m, "'"), text)
    text = _POSIX_DOUBLE_QUOTED_RE.sub(
        lambda m: _redact_quoted_path(m, '"'), text)

    text = _ENV_PATH_RE.sub(_redact_free_path, text)
    text = _WIN_UNQUOTED_RE.sub(_redact_free_path, text)
    text = _POSIX_KNOWN_ROOT_RE.sub(_redact_free_path, text)
    text = _POSIX_UNQUOTED_RE.sub(_redact_free_path, text)

    text = _EMAIL_RE.sub(EMAIL_PLACEHOLDER, text)
    text = _AUTH_HEADER_RE.sub(r'\1: <redacted>', text)
    text = _BEARER_RE.sub(r'\1 <redacted>', text)
    text = _CREDENTIAL_ASSIGN_RE.sub(
        lambda m: m.group(1) + m.group(2) + REDACTED, text)
    text = _IPV4_RE.sub(_safe_ipv4, text)

    return _truncate(text, max_length)


def sanitize_traceback_text(value, max_length=MAX_TRACEBACK_LENGTH):
    """Sanitize formatted Python tracebacks / faulthandler thread dumps."""
    if value is None:
        return ''
    if not isinstance(value, str):
        try:
            value = str(value)
        except Exception:
            return REDACTED
    if not value:
        return ''
    had_trailing_newline = value.endswith(('\n', '\r'))
    lines = []
    for line in value.splitlines():
        match = _TRACEBACK_FRAME_RE.match(line)
        if match:
            lines.append(_redact_frame(match))
        else:
            lines.append(sanitize_text(line, max_length=None))
    result = '\n'.join(lines)
    if had_trailing_newline:
        result += '\n'
    return _truncate(result, max_length)


# ---------------------------------------------------------------------------
#  Structured value sanitization
# ---------------------------------------------------------------------------
def _sanitize_key(key):
    if isinstance(key, str):
        return sanitize_text(key, max_length=MAX_KEY_LENGTH)
    return sanitize_text(str(key), max_length=MAX_KEY_LENGTH)


def sanitize_value(value, key=None, _seen=None, _depth=0):
    """Recursively sanitize arbitrary JSON-like values."""
    if _is_sensitive_key(key):
        return REDACTED

    path_value = _is_path_key(key)
    if isinstance(value, str):
        if path_value:
            return _path_marker(value)
        return sanitize_text(value)
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, os.PathLike):
        return _path_marker(os.fspath(value))
    if _depth >= 10:
        return '<depth-limit>'
    if isinstance(value, bytes):
        return sanitize_text(value.decode('utf-8', errors='replace'))

    if isinstance(value, dict):
        if _normalize_key(key) == 'exception':
            return _sanitize_exception_dict(value)
        if _seen is None:
            _seen = set()
        obj_id = id(value)
        if obj_id in _seen:
            return '<recursive>'
        _seen.add(obj_id)
        try:
            out = {}
            for original_key, item in value.items():
                safe_key = _sanitize_key(original_key)
                if safe_key in out:
                    n = 1
                    while '%s_%s' % (safe_key, n) in out:
                        n += 1
                    safe_key = '%s_%s' % (safe_key, n)
                if _is_sensitive_key(original_key):
                    out[safe_key] = REDACTED
                else:
                    out[safe_key] = sanitize_value(
                        item, key=original_key, _seen=_seen,
                        _depth=_depth + 1)
            return out
        finally:
            _seen.discard(obj_id)

    if isinstance(value, (list, tuple, set)):
        return [
            sanitize_value(item, key=key if path_value else None,
                           _seen=_seen, _depth=_depth + 1)
            for item in value
        ]

    try:
        return sanitize_text(str(value))
    except Exception:
        return REDACTED


def sanitize_record(record):
    """Return a deep copy of *record* that is safe to log.

    Exception tracebacks get special treatment so stack frames keep useful
    relative code paths (e.g. ``app/api.py``) instead of being reduced to a
    generic path placeholder.
    """
    if not isinstance(record, dict):
        return sanitize_value(record)

    out = {}
    for original_key, value in record.items():
        safe_key = _sanitize_key(original_key)
        if _is_sensitive_key(original_key):
            out[safe_key] = REDACTED
        elif _normalize_key(original_key) == 'exception' and isinstance(
                value, dict):
            out[safe_key] = _sanitize_exception_dict(value)
        else:
            out[safe_key] = sanitize_value(value, key=original_key)
    return out


def _sanitize_exception_dict(value):
    out = {}
    for original_key, item in value.items():
        safe_key = _sanitize_key(original_key)
        normalized = _normalize_key(original_key)
        if normalized == 'traceback' and isinstance(item, str):
            out[safe_key] = sanitize_traceback_text(item)
        elif normalized == 'message':
            out[safe_key] = sanitize_text(item)
        elif _is_sensitive_key(original_key):
            out[safe_key] = REDACTED
        else:
            out[safe_key] = sanitize_value(item, key=original_key)
    return out


# ---------------------------------------------------------------------------
#  Existing log files
# ---------------------------------------------------------------------------
def _temp_name(path):
    return path.with_name(
        '%s.privacy-%s.tmp' % (path.name, os.getpid()))


def sanitize_jsonl_file(path):
    """Rewrite an existing JSONL log with sanitized records.

    Returns True when the file was missing/empty, unchanged, or rewritten
    successfully; False if the file could not be processed.
    """
    p = Path(path)
    if not p.exists():
        return True
    tmp = _temp_name(p)
    changed = False
    try:
        with open(p, 'r', encoding='utf-8', errors='replace',
                  newline='') as src, open(
                      tmp, 'w', encoding='utf-8', newline='\n') as dst:
            for line in src:
                if not line.strip():
                    dst.write(line)
                    continue
                raw = line.rstrip('\r\n')
                try:
                    record = json.loads(raw)
                except Exception:
                    safe = sanitize_text(raw, max_length=None)
                else:
                    safe = json.dumps(
                        sanitize_record(record), ensure_ascii=False,
                        default=str)
                if safe != raw:
                    changed = True
                dst.write(safe + '\n')
        if changed:
            os.replace(tmp, p)
        else:
            tmp.unlink()
        return True
    except Exception:
        try:
            if tmp.exists():
                tmp.unlink()
        except Exception:
            pass
        return False


def sanitize_traceback_file(path, max_length=None):
    """Sanitize a plain-text crash log in place."""
    p = Path(path)
    if not p.exists():
        return True
    try:
        with open(p, 'r', encoding='utf-8', errors='replace') as f:
            text = f.read()
    except Exception:
        return False
    safe = sanitize_traceback_text(text, max_length=max_length)
    if safe == text:
        return True
    tmp = _temp_name(p)
    try:
        with open(tmp, 'w', encoding='utf-8', newline='') as f:
            f.write(safe)
        os.replace(tmp, p)
        return True
    except Exception:
        try:
            if tmp.exists():
                tmp.unlink()
        except Exception:
            pass
        return False
