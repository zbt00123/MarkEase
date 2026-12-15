# -*- coding: utf-8 -*-
"""
MarkEase logging system (v2.1.2)

Design goals
------------
- Only errors / crashes are written to disk. Normal operation stays silent.
- Recent INFO events are kept in an in-memory ring buffer; when an error is
  recorded, the whole buffer is attached as ``recent_events`` so the log
  contains the "before / after" context of the failure.
- Output format: JSON Lines (one JSON object per line). Every key and value is
  written in English so the file can be uploaded to an AI for diagnosis.
- Every record is sanitized before it reaches the in-memory ring buffer or
  markease.log: paths, URLs, credentials and other user-identifying data are
  removed while diagnostic fields (event, version, error code, counts, ...)
  are kept.  Existing logs are sanitized once at start-up.
- faulthandler writes to a private staging file outside the shareable logs
  folder.  The staging file is sanitized and merged into fatal_crash.log on
  the next start, so logs offered for issue reports never contain raw crash
  paths.
- Log directory resolution order:
    1. <directory of MarkEase.exe>/logs           (frozen build)
    2. <project_root>/logs                        (development)
    3. %LOCALAPPDATA%\\MarkEase\\logs             (Windows fallback)
    4. ~/.markease/logs                           (cross-platform fallback)
- Fatal interpreter crashes (segfault, stack overflow, ...) are captured by
  ``faulthandler`` into a private staging file; the next start sanitizes it
  and appends it to ``logs/fatal_crash.log``.
- Size-based rotation: each ``markease.log`` is rotated at 5 MB, up to 3
  backups (``markease.log.1`` ... ``markease.log.3``).

Public API
----------
- setup_logging(version, build_tag) -> Path | None
- record_event(event, message=None, level='INFO', **context)   # memory only
- log_error(event, message=None, exception=None, **context)
- log_critical(event, message=None, exception=None, **context)
- get_log_dir() -> Path | None
- get_log_file() -> Path | None
"""

import os
import sys
import json
import time
import threading
import traceback
import faulthandler
import re
import tempfile
from collections import deque
from datetime import datetime, timezone
from pathlib import Path

try:
    from app import log_sanitizer
except Exception:
    try:
        from . import log_sanitizer
    except Exception:
        log_sanitizer = None


# ============================================================
#  Configuration
# ============================================================
_RECENT_MAX = 300                      # ring buffer size (in memory)
_LOG_MAX_BYTES = 5 * 1024 * 1024       # 5 MB per file
_LOG_BACKUP_COUNT = 3
_LOG_PRIVACY_MARKER = '.log-privacy-v1'
_FATAL_RAW_PREFIX = 'fatal_crash_'


# ============================================================
#  Global state
# ============================================================
_initialized = False
_log_dir = None                        # type: Path | None
_log_file = None                       # type: Path | None
_log_lock = threading.Lock()
_recent = deque(maxlen=_RECENT_MAX)
_recent_lock = threading.Lock()
_faulthandler_file = None
_faulthandler_raw_path = None

_app_context = {
    'name': 'MarkEase',
    'version': '0.0.0',
    'build_tag': '',
    'platform': sys.platform,
}


# ============================================================
#  Helpers
# ============================================================
def _now_iso():
    try:
        return datetime.now(timezone.utc).strftime(
            '%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'
    except Exception:
        try:
            return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        except Exception:
            return ''


def _platform_label():
    try:
        if sys.platform == 'win32':
            return 'Windows'
        if sys.platform == 'darwin':
            return 'macOS'
        return 'Linux'
    except Exception:
        return 'Unknown'


def _make_record(level, event, message=None, exception=None, context=None):
    """Build the base JSON record."""
    rec = {
        'timestamp': _now_iso(),
        'level': level,
        'event': event,
        'app': _app_context.get('name', 'MarkEase'),
        'version': _app_context.get('version', '0.0.0'),
        'build_tag': _app_context.get('build_tag', ''),
        'platform': _platform_label(),
        'python_version': sys.version.split()[0],
        'process_id': os.getpid(),
        'thread_name': threading.current_thread().name,
    }
    if message is not None:
        rec['message'] = str(message)
    if exception is not None:
        try:
            rec['exception'] = {
                'type': type(exception).__name__,
                'message': str(exception),
                'traceback': ''.join(traceback.format_exception(
                    type(exception), exception, exception.__traceback__)),
            }
        except Exception as e:
            rec['exception'] = {
                'type': 'Exception',
                'message': 'failed to format exception: %s' % e,
                'traceback': '',
            }
    if context:
        rec['context'] = context
    if log_sanitizer is None:
        return None
    try:
        rec = log_sanitizer.sanitize_record(rec)
    except Exception:
        # Never fall back to writing an unsanitized record.
        return None
    return rec


def _rotate_if_needed():
    """Rotate markease.log when it exceeds _LOG_MAX_BYTES."""
    try:
        if _log_file is None or not _log_file.exists():
            return
        try:
            size = _log_file.stat().st_size
        except Exception:
            return
        if size < _LOG_MAX_BYTES:
            return

        # Shift existing backups: .2 -> .3, .1 -> .2
        for i in range(_LOG_BACKUP_COUNT - 1, 0, -1):
            src = _log_file.with_name(_log_file.name + '.%d' % i)
            dst = _log_file.with_name(_log_file.name + '.%d' % (i + 1))
            if src.exists():
                try:
                    if dst.exists():
                        dst.unlink()
                    src.rename(dst)
                except Exception:
                    pass

        # Current -> .1
        first_backup = _log_file.with_name(_log_file.name + '.1')
        try:
            if first_backup.exists():
                first_backup.unlink()
        except Exception:
            pass
        try:
            _log_file.rename(first_backup)
        except Exception:
            pass
    except Exception:
        pass


def _write_record(rec):
    """Serialize one record to disk. Never raises."""
    if _log_file is None:
        return
    if log_sanitizer is None or not isinstance(rec, dict):
        return
    try:
        # Defence in depth: records should already be sanitized, but check
        # again immediately before serialization.
        rec = log_sanitizer.sanitize_record(rec)
    except Exception:
        return
    try:
        line = json.dumps(rec, ensure_ascii=False, default=str)
    except Exception:
        try:
            line = json.dumps({
                'timestamp': _now_iso(),
                'level': 'ERROR',
                'event': 'log_serialize_failure',
                'message': 'failed to serialize log record',
            })
        except Exception:
            return

    try:
        with _log_lock:
            try:
                _rotate_if_needed()
            except Exception:
                pass
            with open(_log_file, 'a', encoding='utf-8') as f:
                f.write(line)
                f.write('\n')
                f.flush()
    except Exception:
        pass


# ============================================================
#  Public API
# ============================================================
def record_event(event, message=None, level='INFO', **context):
    """
    Store an event in the in-memory ring buffer.
    Never written to disk on its own; only surfaced when an error is logged
    afterwards (as ``recent_events``).
    """
    try:
        rec = _make_record(level, event, message, None, context or None)
        if rec is None:
            return
        with _recent_lock:
            _recent.append(rec)
    except Exception:
        pass


def log_info(event, message=None, **context):
    """Write an INFO record to disk (for traceable one-off events)."""
    try:
        rec = _make_record('INFO', event, message, None, context or None)
        if rec is None:
            return
        _write_record(rec)
    except Exception:
        pass


def log_error(event, message=None, exception=None, **context):
    """
    Write an ERROR record to disk, including a snapshot of the in-memory
    ring buffer as ``recent_events``.
    """
    try:
        rec = _make_record('ERROR', event, message, exception,
                           context or None)
        if rec is None:
            return None
        try:
            with _recent_lock:
                recent_snapshot = list(_recent)
            if recent_snapshot:
                rec['recent_events'] = recent_snapshot
        except Exception:
            pass
        _write_record(rec)
        return rec
    except Exception:
        return None


def log_critical(event, message=None, exception=None, **context):
    """
    Write a CRITICAL record, flush stdout/stderr, and return the record.
    Used for uncaught exceptions and watchdog timeouts.
    """
    try:
        rec = _make_record('CRITICAL', event, message, exception,
                           context or None)
        if rec is None:
            return None
        try:
            with _recent_lock:
                recent_snapshot = list(_recent)
            if recent_snapshot:
                rec['recent_events'] = recent_snapshot
        except Exception:
            pass
        _write_record(rec)
        try:
            sys.stdout.flush()
        except Exception:
            pass
        try:
            sys.stderr.flush()
        except Exception:
            pass
        return rec
    except Exception:
        return None


def get_log_dir():
    return _log_dir


def get_log_file():
    return _log_file


# ============================================================
#  Directory resolution
# ============================================================
def _is_writable_dir(path):
    """Return True if ``path`` can be created and written to."""
    try:
        p = Path(path)
        p.mkdir(parents=True, exist_ok=True)
        test_file = p / '.mk_write_test'
        test_file.write_text('ok', encoding='utf-8')
        try:
            test_file.unlink()
        except Exception:
            pass
        return True
    except Exception:
        return False


def _resolve_log_dir():
    """
    Return the first writable log directory, or None if none is usable.
    Priority:
        1. <exe_dir>/logs          (PyInstaller frozen build)
        2. <project_root>/logs     (development)
        3. %LOCALAPPDATA%/MarkEase/logs
        4. ~/.markease/logs
    """
    candidates = []

    # 1) frozen build: next to the executable
    try:
        if getattr(sys, 'frozen', False):
            exe_dir = Path(sys.executable).resolve().parent
            candidates.append(exe_dir / 'logs')
        else:
            # 2) development: project root (this file lives in app/)
            proj_root = Path(__file__).resolve().parent.parent
            candidates.append(proj_root / 'logs')
    except Exception:
        pass

    # 3) 平台标准日志目录（macOS / Linux）
    try:
        if sys.platform == 'darwin':
            candidates.append(Path.home() / 'Library' / 'Logs' / 'MarkEase')
        elif sys.platform.startswith('linux'):
            state_home = os.environ.get('XDG_STATE_HOME')
            if state_home:
                candidates.append(Path(state_home) / 'markease' / 'logs')
            else:
                candidates.append(Path.home() / '.local' / 'state' /
                                  'markease' / 'logs')
    except Exception:
        pass

    # 4) Windows local appdata
    try:
        local_app = os.environ.get('LOCALAPPDATA')
        if local_app:
            candidates.append(Path(local_app) / 'MarkEase' / 'logs')
    except Exception:
        pass

    # 5) user home fallback
    try:
        candidates.append(Path.home() / '.markease' / 'logs')
    except Exception:
        pass

    for c in candidates:
        try:
            if _is_writable_dir(c):
                return c
        except Exception:
            continue
    return None


# ============================================================
#  faulthandler
# ============================================================
def _fatal_raw_dir():
    return Path(tempfile.gettempdir()) / 'MarkEase' / 'fatal'


def _new_fatal_raw_path():
    try:
        raw_dir = _fatal_raw_dir()
        raw_dir.mkdir(parents=True, exist_ok=True)
        name = '%s%d_%s.log' % (_FATAL_RAW_PREFIX, os.getpid(),
                                time.time_ns())
        return raw_dir / name
    except Exception:
        return None


def _pid_is_alive(pid):
    try:
        pid = int(pid)
    except Exception:
        return False
    if pid <= 0:
        return False
    try:
        import psutil
        if not psutil.pid_exists(pid):
            return False
        try:
            process = psutil.Process(pid)
            return process.status() != psutil.STATUS_ZOMBIE
        except psutil.NoSuchProcess:
            return False
        except Exception:
            return True
    except Exception:
        pass
    if os.name == 'nt':
        try:
            import ctypes
            SYNCHRONIZE = 0x00100000
            handle = ctypes.windll.kernel32.OpenProcess(
                SYNCHRONIZE, False, pid)
            if handle:
                try:
                    # 0x102 = WAIT_TIMEOUT, the process is still running.
                    return ctypes.windll.kernel32.WaitForSingleObject(
                        handle, 0) == 0x102
                finally:
                    ctypes.windll.kernel32.CloseHandle(handle)
        except Exception:
            pass
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except Exception:
        return True


def _fatal_timestamp(path):
    try:
        stamp = datetime.fromtimestamp(
            Path(path).stat().st_mtime, timezone.utc)
        return stamp.strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'
    except Exception:
        return _now_iso()


def _harvest_fatal_crash_logs(log_dir):
    """Merge sanitized crashes from the private staging dir into the log."""
    if log_sanitizer is None:
        return
    raw_dir = _fatal_raw_dir()
    try:
        if not raw_dir.is_dir():
            return
        candidates = sorted(
            raw_dir.glob(_FATAL_RAW_PREFIX + '*.log'),
            key=lambda p: p.stat().st_mtime)
    except Exception:
        return

    target = Path(log_dir) / 'fatal_crash.log'
    for raw in candidates:
        try:
            match = re.match(r'^fatal_crash_(\d+)_', raw.name)
            pid = int(match.group(1)) if match else None
            if pid == os.getpid():
                continue
            if pid is not None and _pid_is_alive(pid):
                continue
            text = raw.read_text(encoding='utf-8', errors='replace')
            if not text.strip():
                try:
                    raw.unlink()
                except Exception:
                    pass
                continue
            safe = log_sanitizer.sanitize_traceback_text(
                text, max_length=None)
            header = '\n===== Fatal crash captured: %s =====\n' % (
                _fatal_timestamp(raw))
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                with open(target, 'a', encoding='utf-8') as f:
                    f.write(header)
                    f.write(safe)
                    if not safe.endswith('\n'):
                        f.write('\n')
            except Exception:
                continue
            try:
                raw.unlink()
            except Exception:
                pass
        except Exception:
            continue


def _sanitize_existing_logs(log_dir):
    """Sanitize logs produced by older MarkEase versions."""
    if log_sanitizer is None:
        return
    directory = Path(log_dir)
    marker = directory / _LOG_PRIVACY_MARKER
    if not marker.exists():
        ok = True
        candidates = [directory / 'markease.log']
        candidates += [
            directory / ('markease.log.%d' % i)
            for i in range(1, _LOG_BACKUP_COUNT + 1)
        ]
        for path in candidates:
            if not path.exists():
                continue
            try:
                if not log_sanitizer.sanitize_jsonl_file(path):
                    ok = False
            except Exception:
                ok = False
        if ok:
            try:
                marker.write_text('sanitized\n', encoding='utf-8')
            except Exception:
                pass

    try:
        log_sanitizer.sanitize_traceback_file(
            directory / 'fatal_crash.log', max_length=None)
    except Exception:
        pass
    try:
        _harvest_fatal_crash_logs(directory)
    except Exception:
        pass


def _setup_faulthandler(log_dir):
    """
    Enable faulthandler into a private staging file.

    The staging file lives outside the shareable logs directory.  On the
    next start it is sanitized and merged into logs/fatal_crash.log, so a
    user never copies raw paths out of the logs directory after a crash.
    """
    global _faulthandler_file, _faulthandler_raw_path
    try:
        crash_path = _new_fatal_raw_path()
        if crash_path is None:
            return
        _faulthandler_file = open(crash_path, 'w', encoding='utf-8')
        _faulthandler_raw_path = crash_path
        faulthandler.enable(file=_faulthandler_file, all_threads=True)
    except Exception:
        _faulthandler_file = None
        _faulthandler_raw_path = None


# ============================================================
#  Exception hooks
# ============================================================
def _install_excepthooks():
    """Install sys.excepthook and threading.excepthook."""
    # ---- main thread ----
    try:
        original_hook = sys.excepthook

        def _hook(exc_type, exc_value, exc_tb):
            try:
                log_critical(
                    'uncaught_exception',
                    message='%s: %s' % (exc_type.__name__, exc_value),
                    exception=exc_value,
                    source='sys.excepthook',
                )
            except Exception:
                pass
            try:
                original_hook(exc_type, exc_value, exc_tb)
            except Exception:
                pass

        sys.excepthook = _hook
    except Exception:
        pass

    # ---- background threads ----
    try:
        original_thread_hook = getattr(threading, 'excepthook', None)
        if original_thread_hook is not None:
            def _thread_hook(args):
                try:
                    thread_name = ''
                    try:
                        thread_name = args.thread.name if args.thread else ''
                    except Exception:
                        thread_name = ''
                    log_critical(
                        'uncaught_exception',
                        message='%s: %s' % (args.exc_type.__name__,
                                            args.exc_value),
                        exception=args.exc_value,
                        source='threading.excepthook',
                        thread=thread_name,
                    )
                except Exception:
                    pass
                try:
                    original_thread_hook(args)
                except Exception:
                    pass

            threading.excepthook = _thread_hook
    except Exception:
        pass


# ============================================================
#  Init
# ============================================================
def setup_logging(version='0.0.0', build_tag=''):
    """
    Initialize the logging subsystem.

    Parameters
    ----------
    version   : str  current app version, e.g. "2.2.3"
    build_tag : str  front-end build tag, e.g. "render-v23"

    Returns
    -------
    Path | None  the resolved log directory, or None if none was writable.
    """
    global _initialized, _log_dir, _log_file

    if _initialized:
        return _log_dir

    try:
        _app_context['version'] = str(version or '0.0.0')
        _app_context['build_tag'] = str(build_tag or '')
        _app_context['platform'] = _platform_label()
    except Exception:
        pass

    try:
        log_dir = _resolve_log_dir()
    except Exception:
        log_dir = None

    if log_dir is None:
        _initialized = True
        return None

    try:
        _log_dir = Path(log_dir)
        _log_file = _log_dir / 'markease.log'
    except Exception:
        _initialized = True
        return None

    # Sanitize logs left by older versions before opening anything for append.
    try:
        _sanitize_existing_logs(_log_dir)
    except Exception:
        pass

    # faulthandler must run before any C-level crash can occur
    try:
        _setup_faulthandler(_log_dir)
    except Exception:
        pass

    # global exception hooks
    try:
        _install_excepthooks()
    except Exception:
        pass

    _initialized = True
    return _log_dir
