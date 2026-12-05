# -*- coding: utf-8 -*-
"""崩溃恢复 / macOS 正常退出标记单元测试（不依赖真实桌面环境）。

用法：python scripts/tests/test_crash_recovery.py
"""
import json
import os
import shutil
import sys
import tempfile
import types
import unittest
from unittest import mock

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, ROOT)

# 单元测试不需要真正的 pywebview（本机/CI 未必安装 cocoa/GTK 后端）。
if 'webview' not in sys.modules:
    _webview_stub = types.ModuleType('webview')
    _webview_stub.FileDialog = types.SimpleNamespace(OPEN=0, SAVE=1)
    _webview_stub.OPEN_DIALOG = 0
    _webview_stub.SAVE_DIALOG = 1
    sys.modules['webview'] = _webview_stub

import app.crash_recovery as crash_recovery  # noqa: E402
import app.api as api_module  # noqa: E402


class GuardianRestartTest(unittest.TestCase):
    def setUp(self):
        self.spawned = []
        self._patches = [
            mock.patch.object(crash_recovery, '_wait_for_pid',
                              side_effect=lambda pid: None),
            mock.patch.object(crash_recovery, '_spawn_detached',
                              side_effect=lambda args: self.spawned.append(
                                  list(args))),
        ]
        for p in self._patches:
            p.start()
        self.dirs = []

    def tearDown(self):
        for p in reversed(self._patches):
            p.stop()
        for d in self.dirs:
            shutil.rmtree(d, ignore_errors=True)

    def _session(self, clean=False, draft=False, restarts=0):
        d = tempfile.mkdtemp(prefix='mk-guardian-test-')
        self.dirs.append(d)
        meta = {
            'clean_exit': clean,
            'has_draft': draft,
            'restart_count': restarts,
        }
        with open(os.path.join(d, crash_recovery.SESSION_FILE), 'w',
                  encoding='utf-8') as f:
            json.dump(meta, f)
        if draft:
            with open(os.path.join(d, crash_recovery.DRAFT_FILE), 'w',
                      encoding='utf-8') as f:
                f.write('unsaved content')
        return d

    def test_clean_exit_never_restarts(self):
        d = self._session(clean=True, draft=True)
        self.assertEqual(crash_recovery.run_guardian(d, '1'), 0)
        self.assertEqual(self.spawned, [])
        self.assertFalse(os.path.exists(d))

    def test_no_draft_does_not_restart(self):
        # 平台差异导致 clean_exit 没写成功时，没有草稿也不应把窗口拉起来
        d = self._session(clean=False, draft=False)
        self.assertEqual(crash_recovery.run_guardian(d, '1'), 0)
        self.assertEqual(self.spawned, [])
        self.assertFalse(os.path.exists(d))

    def test_crash_with_draft_restarts(self):
        d = self._session(clean=False, draft=True)
        self.assertEqual(crash_recovery.run_guardian(d, '1'), 0)
        self.assertEqual(len(self.spawned), 1)
        self.assertIn('--crash-restart', self.spawned[0])
        with open(os.path.join(d, crash_recovery.SESSION_FILE), 'r',
                  encoding='utf-8') as f:
            meta = json.load(f)
        self.assertEqual(meta['restart_count'], 1)
        self.assertTrue(os.path.exists(
            os.path.join(d, crash_recovery.DRAFT_FILE)))

    def test_restart_limit_keeps_draft(self):
        d = self._session(clean=False, draft=True,
                          restarts=crash_recovery.MAX_RESTARTS)
        self.assertEqual(crash_recovery.run_guardian(d, '1'), 0)
        self.assertEqual(self.spawned, [])
        self.assertTrue(os.path.exists(
            os.path.join(d, crash_recovery.DRAFT_FILE)))


class MacCloseMarksCleanTest(unittest.TestCase):
    """macOS 上 ⌘W/⌘Q 的 close_window 必须先写正常退出标记再 os._exit。"""

    class _Window:
        def evaluate_js(self, _js):
            return True

        def destroy(self):
            raise AssertionError('macOS clean close should use quit_immediately')

    def _make_api(self, dirty):
        api = api_module.Api.__new__(api_module.Api)
        api._picker_windows = []
        api._about_window = None
        api._help_window = None
        api._window = self._Window()
        api._is_dirty = dirty
        api._force_close = False
        api._crash_cache = None
        calls = []
        api.mark_clean_exit = lambda: calls.append('mark_clean_exit') or {
            'ok': True}
        return api, calls

    def test_clean_close_marks_before_quit(self):
        api, calls = self._make_api(dirty=False)

        def _quit():
            calls.append('quit_immediately')
            return True

        with mock.patch.object(api_module.platform, 'is_macos', True), \
                mock.patch.object(api_module.platform, 'quit_immediately',
                                  side_effect=_quit):
            result = api.close_window()
        self.assertTrue(result.get('ok'))
        self.assertEqual(calls, ['mark_clean_exit', 'quit_immediately'])

    def test_dirty_close_does_not_mark_clean(self):
        api, calls = self._make_api(dirty=True)
        with mock.patch.object(api_module.platform, 'is_macos', True), \
                mock.patch.object(api_module.platform, 'quit_immediately',
                                  side_effect=lambda: calls.append('quit')):
            result = api.close_window()
        self.assertTrue(result.get('ok'))
        # 脏文档交给前端保存对话框，不能提前写 clean_exit
        self.assertEqual(calls, [])


if __name__ == '__main__':
    unittest.main()
