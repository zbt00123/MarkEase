# -*- coding: utf-8 -*-
"""MarkEase 崩溃恢复缓存与守护进程（v2.2.0）。

设计目标：
- 编辑中的文档内容定期写入系统临时目录，主进程崩溃后仍可恢复。
- 主进程异常退出后，由独立的守护进程自动重启 MarkEase 并加载缓存。
- 用户保存、选择“不保存”或正常退出时清理缓存。
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RECOVERY_ROOT = os.path.join(tempfile.gettempdir(), 'MarkEase', 'recovery')
SESSION_FILE = 'session.json'
DRAFT_FILE = 'draft.md'
MAX_RESTARTS = 3
WRITE_INTERVAL_SEC = 1.0
STALE_SECONDS = 7 * 24 * 60 * 60


def _now_iso():
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


def _atomic_write_text(path, text):
    folder = os.path.dirname(path)
    os.makedirs(folder, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix='.mk-', suffix='.tmp', dir=folder)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
            f.flush()
            try:
                os.fsync(f.fileno())
            except Exception:
                pass
        os.replace(tmp, path)
    except Exception:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            pass
        raise


def _atomic_write_json(path, data):
    _atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2))


def _read_json(path):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _read_text(path):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return f.read()
    except Exception:
        return None


def _is_pid_alive(pid):
    try:
        pid = int(pid)
    except Exception:
        return False
    if pid <= 0:
        return False
    try:
        import psutil
        return psutil.pid_exists(pid)
    except Exception:
        pass
    if os.name == 'nt':
        try:
            import ctypes
            SYNCHRONIZE = 0x00100000
            handle = ctypes.windll.kernel32.OpenProcess(
                SYNCHRONIZE, False, pid)
            if not handle:
                return False
            try:
                # WAIT_TIMEOUT = 0x102 means still running
                return ctypes.windll.kernel32.WaitForSingleObject(
                    handle, 0) == 0x102
            finally:
                ctypes.windll.kernel32.CloseHandle(handle)
        except Exception:
            return False
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except Exception:
        return False


def _new_session_dir():
    os.makedirs(RECOVERY_ROOT, exist_ok=True)
    stamp = time.strftime('%Y%m%d-%H%M%S', time.localtime())
    name = '%s-%s-%s' % (stamp, os.getpid(), uuid.uuid4().hex[:8])
    path = os.path.join(RECOVERY_ROOT, name)
    os.makedirs(path, exist_ok=True)
    return path


def cleanup_stale_sessions():
    """清理正常退出 / 过期的缓存目录；保留仍在使用的崩溃草稿。"""
    try:
        if not os.path.isdir(RECOVERY_ROOT):
            return
        now = time.time()
        for name in os.listdir(RECOVERY_ROOT):
            path = os.path.join(RECOVERY_ROOT, name)
            if not os.path.isdir(path):
                continue
            meta = _read_json(os.path.join(path, SESSION_FILE))
            try:
                mtime = os.path.getmtime(path)
            except Exception:
                mtime = now
            clean = bool(meta.get('clean_exit'))
            has_draft = bool(meta.get('has_draft')) and os.path.exists(
                os.path.join(path, DRAFT_FILE))
            stale = (now - mtime) > STALE_SECONDS
            pid_alive = _is_pid_alive(meta.get('pid'))
            # 正常退出的会话保留 60 秒，给守护进程读取 clean_exit 的机会
            if clean:
                if (now - mtime) > 60:
                    shutil.rmtree(path, ignore_errors=True)
            elif stale or (not has_draft and not pid_alive and
                           (now - mtime) > 60):
                shutil.rmtree(path, ignore_errors=True)
    except Exception:
        pass


def find_pending_sessions(exclude_dir=None):
    """返回仍可恢复的草稿会话（按更新时间倒序）。"""
    out = []
    try:
        if not os.path.isdir(RECOVERY_ROOT):
            return out
        exclude = os.path.normcase(os.path.abspath(exclude_dir)) \
            if exclude_dir else ''
        for name in os.listdir(RECOVERY_ROOT):
            path = os.path.join(RECOVERY_ROOT, name)
            if not os.path.isdir(path):
                continue
            if exclude and os.path.normcase(os.path.abspath(path)) == exclude:
                continue
            meta = _read_json(os.path.join(path, SESSION_FILE))
            if meta.get('clean_exit'):
                continue
            if not meta.get('has_draft'):
                continue
            if not os.path.exists(os.path.join(path, DRAFT_FILE)):
                continue
            # 主进程还活着：可能是另一个正常运行的 MarkEase 实例，不抢它的草稿
            pid = meta.get('pid')
            if pid and _is_pid_alive(pid) and int(pid) != os.getpid():
                continue
            content = _read_text(os.path.join(path, DRAFT_FILE))
            if content is None:
                continue
            out.append({
                'dir': path,
                'session_file': os.path.join(path, SESSION_FILE),
                'draft_file': os.path.join(path, DRAFT_FILE),
                'content': content,
                'meta': meta,
                'updated_at': meta.get('updated_at') or '',
            })
    except Exception:
        pass
    out.sort(key=lambda x: x.get('updated_at') or '', reverse=True)
    return out


class CrashRecoveryCache:
    """单个 MarkEase 会话的磁盘草稿缓存。"""

    def __init__(self, session_dir=None):
        self.dir = os.path.abspath(session_dir) if session_dir \
            else _new_session_dir()
        os.makedirs(self.dir, exist_ok=True)
        self.session_file = os.path.join(self.dir, SESSION_FILE)
        self.draft_file = os.path.join(self.dir, DRAFT_FILE)
        self._lock = threading.Lock()
        self._write_lock = threading.Lock()
        self._snapshot = None
        self._generation = 0
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread = None
        self._meta = _read_json(self.session_file)
        if not self._meta:
            self._meta = {
                'session_id': os.path.basename(self.dir),
                'created_at': _now_iso(),
                'updated_at': _now_iso(),
                'pid': os.getpid(),
                'clean_exit': False,
                # 元数据丢失但草稿仍在时，仍尝试恢复
                'has_draft': os.path.exists(self.draft_file),
                'restart_count': 0,
            }
            try:
                _atomic_write_json(self.session_file, self._meta)
            except Exception:
                pass
        self._thread = threading.Thread(
            target=self._writer_loop, name='MarkEaseDraftCache', daemon=True)
        self._thread.start()

    # ---------- 元数据 ----------
    def _load_meta(self):
        data = _read_json(self.session_file)
        if data:
            self._meta = data
        return self._meta

    def _write_meta(self):
        self._meta['pid'] = os.getpid()
        self._meta['updated_at'] = _now_iso()
        _atomic_write_json(self.session_file, self._meta)

    def begin_restore(self):
        """崩溃重启后接管同一个会话。"""
        self._load_meta()
        self._meta['pid'] = os.getpid()
        self._meta['clean_exit'] = False
        try:
            self._write_meta()
        except Exception:
            pass

    @property
    def restart_count(self):
        try:
            return int(self._load_meta().get('restart_count') or 0)
        except Exception:
            return 0

    # ---------- 写缓存 ----------
    def note_content(self, content, file_path='', doc_dir=''):
        if content is None:
            content = ''
        # 新建空白文档且从未有过草稿时无需写盘
        if not content and not file_path and not self._meta.get('has_draft'):
            return
        snapshot = {
            'content': str(content),
            'file_path': file_path or '',
            'doc_dir': doc_dir or '',
            'generation': self._generation,
        }
        with self._lock:
            snapshot['generation'] = self._generation
            self._snapshot = snapshot
        self._wake.set()

    def _take_snapshot(self):
        with self._lock:
            snap = self._snapshot
            self._snapshot = None
        return snap

    def _writer_loop(self):
        last_write = 0.0
        while not self._stop.is_set():
            self._wake.wait(WRITE_INTERVAL_SEC)
            if self._stop.is_set():
                break
            self._wake.clear()
            now = time.monotonic()
            remaining = WRITE_INTERVAL_SEC - (now - last_write)
            if remaining > 0:
                self._stop.wait(remaining)
            if self._stop.is_set():
                break
            snap = self._take_snapshot()
            if not snap:
                continue
            try:
                self._write_snapshot(snap)
                last_write = time.monotonic()
            except Exception:
                pass

    def _write_snapshot(self, snap):
        if self._stop.is_set():
            return
        with self._write_lock:
            if self._stop.is_set():
                return
            if snap.get('generation') != self._generation:
                return
            self._write_snapshot_locked(snap)

    def _write_snapshot_locked(self, snap):
        content = snap.get('content') or ''
        _atomic_write_text(self.draft_file, content)
        meta = dict(self._meta)
        meta.update({
            'updated_at': _now_iso(),
            'pid': os.getpid(),
            'file_path': snap.get('file_path') or '',
            'doc_dir': snap.get('doc_dir') or '',
            'has_draft': True,
            'clean_exit': False,
        })
        _atomic_write_json(self.session_file, meta)
        self._meta = meta

    def flush(self):
        snap = self._take_snapshot()
        if not snap:
            return
        try:
            self._write_snapshot(snap)
        except Exception:
            pass

    def clear_draft(self):
        with self._lock:
            self._snapshot = None
            self._generation += 1
        self._wake.clear()
        with self._write_lock:
            try:
                if os.path.exists(self.draft_file):
                    os.remove(self.draft_file)
            except Exception:
                pass
            try:
                self._load_meta()
                self._meta['has_draft'] = False
                self._meta['clean_exit'] = False
                self._write_meta()
            except Exception:
                pass

    def mark_clean_exit(self):
        self._stop.set()
        self._wake.set()
        try:
            if self._thread is not None:
                self._thread.join(timeout=2.0)
        except Exception:
            pass
        with self._write_lock:
            try:
                if os.path.exists(self.draft_file):
                    os.remove(self.draft_file)
            except Exception:
                pass
            try:
                self._load_meta()
                self._meta['has_draft'] = False
                self._meta['clean_exit'] = True
                self._write_meta()
            except Exception:
                pass

    # ---------- 读取 ----------
    def load_draft(self):
        meta = self._load_meta()
        if not meta.get('has_draft'):
            return None
        if not os.path.exists(self.draft_file):
            return None
        content = _read_text(self.draft_file)
        if content is None:
            return None
        return {
            'content': content,
            'path': meta.get('file_path') or '',
            'doc_dir': meta.get('doc_dir') or '',
            'updated_at': meta.get('updated_at') or '',
        }

    def discard_and_delete(self):
        """放弃整个会话（正常清理 / 已接管其他草稿后）。"""
        self._stop.set()
        self._wake.set()
        try:
            if self._thread is not None:
                self._thread.join(timeout=1.0)
        except Exception:
            pass
        try:
            shutil.rmtree(self.dir, ignore_errors=True)
        except Exception:
            pass


# ============================================================
#  守护进程
# ============================================================
def _app_launch_command():
    if getattr(sys, 'frozen', False):
        return [sys.executable]
    return [sys.executable, os.path.join(APP_DIR, 'main.py')]


def _spawn_detached(args):
    cmd = _app_launch_command() + list(args)
    if getattr(sys, 'frozen', False):
        cwd = os.path.dirname(os.path.abspath(sys.executable))
    else:
        cwd = APP_DIR
    kwargs = {
        'cwd': cwd,
        'stdin': subprocess.DEVNULL,
        'stdout': subprocess.DEVNULL,
        'stderr': subprocess.DEVNULL,
        'close_fds': True,
    }
    if os.name == 'nt':
        kwargs['creationflags'] = (
            0x00000008 |  # DETACHED_PROCESS
            0x00000200 |  # CREATE_NEW_PROCESS_GROUP
            getattr(subprocess, 'CREATE_NO_WINDOW', 0)
        )
    else:
        kwargs['start_new_session'] = True
    return subprocess.Popen(cmd, **kwargs)


def start_guardian(session_dir, parent_pid=None):
    """由主进程调用：启动独立守护进程，主进程崩溃后负责重启。"""
    if parent_pid is None:
        parent_pid = os.getpid()
    try:
        _spawn_detached(['--crash-guardian', session_dir, str(parent_pid)])
        return True
    except Exception:
        return False


def _wait_for_pid(pid):
    try:
        import psutil
        proc = psutil.Process(int(pid))
        proc.wait()
        return
    except Exception:
        pass
    if os.name == 'nt':
        try:
            import ctypes
            SYNCHRONIZE = 0x00100000
            INFINITE = 0xFFFFFFFF
            handle = ctypes.windll.kernel32.OpenProcess(
                SYNCHRONIZE, False, int(pid))
            if handle:
                try:
                    ctypes.windll.kernel32.WaitForSingleObject(handle, INFINITE)
                finally:
                    ctypes.windll.kernel32.CloseHandle(handle)
                return
        except Exception:
            pass
    # 最后兜底：轮询
    while _is_pid_alive(pid):
        time.sleep(0.5)


def _guardian_log(session_dir, message):
    try:
        try:
            from app import log_sanitizer
            message = log_sanitizer.sanitize_text(
                message, max_length=None)
        except Exception:
            pass
        with open(os.path.join(session_dir, 'guardian.log'), 'a',
                  encoding='utf-8') as f:
            f.write('%s %s\n' % (_now_iso(), message))
    except Exception:
        pass


def run_guardian(session_dir, parent_pid):
    """守护进程入口：等待主进程退出；异常退出则重启并恢复草稿。"""
    if not session_dir:
        return 1
    session_dir = os.path.abspath(session_dir)
    if not os.path.isdir(session_dir):
        return 1
    _guardian_log(session_dir, 'guardian started; parent=%s' % parent_pid)
    _wait_for_pid(parent_pid)
    time.sleep(0.6)
    _guardian_log(session_dir, 'parent exited')
    meta = _read_json(os.path.join(session_dir, SESSION_FILE))

    # 只有“没有正常退出标记”且确实存在可恢复草稿时才重启。
    # 正常关闭（⌘W / ⌘Q / 关闭按钮 / 文件菜单退出）即使因为平台差异
    # 没来得及写 clean_exit，只要没有草稿也不应该拉起新窗口——那会让
    # 用户看到“关掉的窗口又自己回来了”。真正有未保存内容时会写草稿。
    has_draft = os.path.exists(os.path.join(session_dir, DRAFT_FILE))
    if meta.get('clean_exit'):
        _guardian_log(session_dir, 'clean exit; removing session')
        shutil.rmtree(session_dir, ignore_errors=True)
        return 0
    if not has_draft:
        _guardian_log(session_dir, 'no recoverable draft; removing session')
        shutil.rmtree(session_dir, ignore_errors=True)
        return 0
    try:
        count = int(meta.get('restart_count') or 0)
    except Exception:
        count = 0
    if count >= MAX_RESTARTS:
        _guardian_log(session_dir, 'restart limit reached; keep draft')
        return 0
    meta['restart_count'] = count + 1
    meta['updated_at'] = _now_iso()
    try:
        _atomic_write_json(os.path.join(session_dir, SESSION_FILE), meta)
    except Exception:
        pass
    _guardian_log(session_dir, 'restarting app; attempt=%s' % (count + 1))
    try:
        _spawn_detached(['--crash-restart', session_dir])
        return 0
    except Exception as e:
        _guardian_log(session_dir, 'restart failed: %s' % e)
        return 1
