# -*- coding: utf-8 -*-
"""平台层“在文件管理器中定位文件”单元测试（不依赖真实桌面环境）。

用法：python scripts/tests/test_reveal.py
"""
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, ROOT)

from app.platform.linux import LinuxPlatform  # noqa: E402
from app.platform.mac import MacPlatform      # noqa: E402
from app.platform.base import PlatformBase    # noqa: E402


class LinuxRevealTest(unittest.TestCase):
    def setUp(self):
        self.p = LinuxPlatform()
        self.path = os.path.join(ROOT, 'docs', 'README_ZH.md')

    def test_filemanager1_showitems_preferred(self):
        calls = []

        def fake_run(argv, **kw):
            calls.append(('run', argv))
            return mock.Mock(returncode=0)

        def fake_popen(argv, **kw):
            calls.append(('popen', argv))
            return mock.Mock()

        with mock.patch('shutil.which', side_effect=lambda n: '/usr/bin/' + n if n in ('dbus-send', 'nautilus') else None), \
             mock.patch('subprocess.run', side_effect=fake_run), \
             mock.patch('subprocess.Popen', side_effect=fake_popen):
            r = self.p.reveal(self.path)
        self.assertTrue(r.get('ok'))
        self.assertEqual(calls[0][0], 'run')
        self.assertIn('org.freedesktop.FileManager1.ShowItems', calls[0][1])
        self.assertEqual(len(calls), 1)

    def test_falls_back_to_select(self):
        calls = []

        def fake_run(argv, **kw):
            return mock.Mock(returncode=1)

        def fake_popen(argv, **kw):
            calls.append(argv)
            return mock.Mock()

        def which(name):
            return '/usr/bin/nautilus' if name == 'nautilus' else None

        with mock.patch('shutil.which', side_effect=which), \
             mock.patch('subprocess.run', side_effect=fake_run), \
             mock.patch('subprocess.Popen', side_effect=fake_popen):
            r = self.p.reveal(self.path)
        self.assertTrue(r.get('ok'))
        self.assertEqual(calls[-1][0], '/usr/bin/nautilus')
        self.assertIn('--select', calls[-1])
        self.assertIn(self.path, calls[-1])

    def test_last_resort_opens_folder(self):
        calls = []

        def fake_popen(argv, **kw):
            calls.append(argv)
            return mock.Mock()

        with mock.patch('shutil.which', return_value=None), \
             mock.patch('subprocess.Popen', side_effect=fake_popen):
            r = self.p.reveal(self.path)
        self.assertTrue(r.get('ok'))
        self.assertEqual(calls[-1][0], 'xdg-open')
        self.assertEqual(calls[-1][1], os.path.dirname(self.path))

    def test_missing_file(self):
        with mock.patch('shutil.which', return_value=None):
            r = self.p.reveal(os.path.join(ROOT, 'no-such-file.md'))
        self.assertFalse(r.get('ok'))


class MacRevealTest(unittest.TestCase):
    def setUp(self):
        self.p = MacPlatform()
        self.path = os.path.join(ROOT, 'docs', 'README_ZH.md')

    def test_reveal_uses_applescript(self):
        calls = []

        def fake_run(argv, **kw):
            calls.append(argv)
            return mock.Mock(returncode=0)

        with mock.patch('subprocess.run', side_effect=fake_run):
            r = self.p.reveal(self.path)
        self.assertTrue(r.get('ok'))
        self.assertEqual(calls[0][0], 'osascript')
        self.assertIn(self.path, calls[0])

    def test_reveal_falls_back_to_open_r(self):
        calls = []

        def fake_run(argv, **kw):
            return mock.Mock(returncode=1)

        def fake_popen(argv, **kw):
            calls.append(argv)
            return mock.Mock()

        with mock.patch('subprocess.run', side_effect=fake_run), \
             mock.patch('subprocess.Popen', side_effect=fake_popen):
            r = self.p.reveal(self.path)
        self.assertTrue(r.get('ok'))
        self.assertEqual(calls[-1][:2], ['open', '-R'])
        self.assertEqual(calls[-1][2], self.path)


class BaseRevealTest(unittest.TestCase):
    def test_base_reveal_opens_folder(self):
        p = PlatformBase()
        calls = []
        with mock.patch('subprocess.Popen', side_effect=lambda argv, **kw: calls.append(argv)):
            r = p.reveal(os.path.join(ROOT, 'docs'))
        self.assertTrue(r.get('ok'))
        self.assertTrue(calls)


if __name__ == '__main__':
    unittest.main()
