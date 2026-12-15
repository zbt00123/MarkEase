# -*- coding: utf-8 -*-
"""Log privacy sanitization tests (no desktop environment required).

Run with:
    python scripts/tests/test_logging_sanitization.py
"""

import json
import os
import shutil
import sys
import tempfile
import traceback
import unittest
from pathlib import Path
from unittest import mock

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, ROOT)

from app import log_sanitizer  # noqa: E402
from app import logging_setup  # noqa: E402


SECRET_PATH = r'C:\Users\alice\Documents\Secret Plan.md'
SECRET_URL = 'https://example.com/private/plan.md?token=xyz'


class SanitizeTextTest(unittest.TestCase):
    def assertNoSecret(self, text):
        for needle in ('alice', 'Secret', 'Documents', 'example.com',
                       'private', 'token=xyz'):
            self.assertNotIn(needle, text)

    def test_windows_path_unquoted(self):
        out = log_sanitizer.sanitize_text(
            'failed to open %s: denied' % SECRET_PATH)
        self.assertNoSecret(out)
        self.assertIn('<path', out)
        self.assertIn(': denied', out)

    def test_windows_path_quoted(self):
        out = log_sanitizer.sanitize_text(
            "failed: '%s': denied" % SECRET_PATH)
        self.assertNoSecret(out)
        self.assertIn('<path:ext=.md>', out)
        self.assertIn(': denied', out)

    def test_windows_path_with_apostrophe(self):
        out = log_sanitizer.sanitize_text(
            "\"C:\\Users\\alice\\Documents\\Bob's Secret.md\"")
        self.assertNoSecret(out)
        self.assertIn('<path:ext=.md>', out)

    def test_posix_path_with_spaces(self):
        out = log_sanitizer.sanitize_text(
            '/Users/alice/Documents/Secret Plan.md: missing')
        self.assertNoSecret(out)
        self.assertIn('<path:ext=.md>', out)
        self.assertIn(': missing', out)

    def test_environment_and_home_paths(self):
        for raw in (
                r'~/Documents/Secret Plan.md: denied',
                r'%USERPROFILE%\Documents\Secret Plan.md: denied'):
            out = log_sanitizer.sanitize_text(raw)
            self.assertNoSecret(out)
            self.assertIn(': denied', out)

    def test_urls_keep_only_scheme(self):
        out = log_sanitizer.sanitize_text(
            'download %s failed' % SECRET_URL)
        self.assertNoSecret(out)
        self.assertIn('<url:https>', out)
        self.assertIn('failed', out)

    def test_www_url(self):
        out = log_sanitizer.sanitize_text(
            'see www.example.com/private/plan.md')
        self.assertNotIn('example.com', out)
        self.assertNotIn('private', out)
        self.assertIn('<url>', out)

    def test_credentials(self):
        out = log_sanitizer.sanitize_text(
            'Authorization: Bearer abc.def password=hunter2 token=xyz')
        self.assertNotIn('abc.def', out)
        self.assertNotIn('hunter2', out)
        self.assertNotIn('token=xyz', out)
        self.assertIn('<redacted>', out)

    def test_email_and_ip(self):
        out = log_sanitizer.sanitize_text(
            'mail alice@example.com from 10.1.2.3 via 127.0.0.1')
        self.assertNotIn('alice@example.com', out)
        self.assertNotIn('10.1.2.3', out)
        self.assertIn('<email>', out)
        self.assertIn('<ip>', out)
        self.assertIn('127.0.0.1', out)

    def test_safe_diagnostics_are_preserved(self):
        raw = ('event=webview2_process_failed exit_code=-1073741819 '
               'port=4856 version=2.2.3 build=2.2.3.1')
        self.assertEqual(raw, log_sanitizer.sanitize_text(raw))

    def test_html_closing_tag_is_not_a_path(self):
        out = log_sanitizer.sanitize_text("Unexpected token '</div>'")
        self.assertIn('</div>', out)

    def test_idempotent(self):
        raw = ('failed %s %s Authorization: Bearer abc '
               'mail alice@example.com' % (SECRET_PATH, SECRET_URL))
        once = log_sanitizer.sanitize_text(raw)
        twice = log_sanitizer.sanitize_text(once)
        self.assertEqual(once, twice)


class SanitizeRecordTest(unittest.TestCase):
    def test_context_values_and_sensitive_keys(self):
        record = {
            'event': 'open_file_dialog_failed',
            'version': '2.2.3',
            'exit_code': -1073741819,
            'context': {
                'path': SECRET_PATH,
                'url': SECRET_URL,
                'token': 'secret-token',
                'source': 'app.js:12',
                'nested': {
                    'password': 'hunter2',
                    'file': 'private.md',
                    'enabled': True,
                    'count': 2,
                },
            },
        }
        out = log_sanitizer.sanitize_record(record)
        rendered = json.dumps(out, ensure_ascii=False)
        for needle in ('alice', 'Secret', 'example.com', 'secret-token',
                       'hunter2', 'private.md'):
            self.assertNotIn(needle, rendered)
        self.assertEqual(out['version'], '2.2.3')
        self.assertEqual(out['exit_code'], -1073741819)
        self.assertTrue(out['context']['path'].startswith('<path'))
        self.assertEqual(out['context']['url'], '<url:https>')
        self.assertEqual(out['context']['token'], '<redacted>')
        self.assertEqual(out['context']['source'], 'app.js:12')
        self.assertEqual(out['context']['nested']['password'], '<redacted>')
        self.assertTrue(
            out['context']['nested']['file'].startswith('<path'))
        self.assertIs(out['context']['nested']['enabled'], True)
        self.assertEqual(out['context']['nested']['count'], 2)

    def test_exception_traceback_keeps_relative_app_frame(self):
        try:
            raise FileNotFoundError('cannot open ' + SECRET_PATH)
        except Exception as exc:
            raw_tb = ''.join(
                traceback.format_exception(type(exc), exc,
                                           exc.__traceback__))
            record = {
                'event': 'import_pdf_failed',
                'exception': {
                    'type': type(exc).__name__,
                    'message': str(exc),
                    'traceback': raw_tb,
                },
            }
        out = log_sanitizer.sanitize_record(record)
        rendered = json.dumps(out, ensure_ascii=False)
        self.assertNotIn('alice', rendered)
        self.assertNotIn('Secret', rendered)
        self.assertNotIn(Path(ROOT).as_posix(), rendered)
        relative_test_file = Path(__file__).resolve().relative_to(
            Path(ROOT).resolve()).as_posix()
        self.assertIn(relative_test_file, rendered)
        self.assertIn('<path:ext=.md>', rendered)

    def test_idempotent(self):
        record = {
            'message': 'failed ' + SECRET_PATH,
            'context': {'path': SECRET_PATH, 'url': SECRET_URL},
        }
        once = log_sanitizer.sanitize_record(record)
        twice = log_sanitizer.sanitize_record(once)
        self.assertEqual(once, twice)


class LogFileSanitizeTest(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp(prefix='mk-log-test-')

    def tearDown(self):
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_jsonl_file(self):
        path = Path(self.temp_dir) / 'markease.log'
        records = [
            {
                'event': 'startup_file_queued',
                'level': 'INFO',
                'version': '2.2.2',
                'context': {'path': SECRET_PATH},
            },
            {
                'event': 'open_file_dialog_failed',
                'level': 'ERROR',
                'message': 'cannot open ' + SECRET_PATH,
                'context': {'url': SECRET_URL, 'token': 'abc'},
            },
        ]
        path.write_text(
            '\n'.join(json.dumps(r, ensure_ascii=False)
                      for r in records) + '\n' +
            'legacy line ' + SECRET_PATH + '\n',
            encoding='utf-8')
        self.assertTrue(log_sanitizer.sanitize_jsonl_file(path))
        text = path.read_text(encoding='utf-8')
        for needle in ('alice', 'Secret', 'example.com'):
            self.assertNotIn(needle, text)
        first = json.loads(text.splitlines()[0])
        self.assertEqual(first['event'], 'startup_file_queued')
        self.assertEqual(first['version'], '2.2.2')
        self.assertTrue(first['context']['path'].startswith('<path'))
        second = json.loads(text.splitlines()[1])
        self.assertEqual(second['context']['token'], '<redacted>')

    def test_traceback_file(self):
        path = Path(self.temp_dir) / 'fatal_crash.log'
        path.write_text(
            'Fatal Python error: Segmentation fault\n\n'
            'Current thread 0x1 (most recent call first):\n'
            '  File "C:\\Users\\alice\\app\\main.py", line 10 in main\n'
            'Thread 0x2 (most recent call first):\n'
            '  File "C:\\Users\\alice\\app\\api.py", line 20 in open_file\n',
            encoding='utf-8')
        self.assertTrue(log_sanitizer.sanitize_traceback_file(path))
        text = path.read_text(encoding='utf-8')
        self.assertNotIn('alice', text)
        self.assertIn('in main', text)
        self.assertIn('in open_file', text)


class LoggingIntegrationTest(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp(prefix='mk-log-int-')
        self.old_file = logging_setup._log_file
        self.old_dir = logging_setup._log_dir
        logging_setup._log_dir = Path(self.temp_dir)
        logging_setup._log_file = Path(self.temp_dir) / 'markease.log'
        logging_setup._recent.clear()

    def tearDown(self):
        logging_setup._log_file = self.old_file
        logging_setup._log_dir = self.old_dir
        logging_setup._recent.clear()
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_new_records_and_recent_events_are_sanitized(self):
        logging_setup.record_event(
            'startup_file_detected', path=SECRET_PATH)
        logging_setup.log_info(
            'startup_file_queued', path=SECRET_PATH)
        try:
            raise FileNotFoundError('cannot open ' + SECRET_PATH)
        except Exception as exc:
            rec = logging_setup.log_error(
                'open_file_dialog_failed',
                'Failed to read ' + SECRET_PATH,
                exception=exc, path=SECRET_PATH, url=SECRET_URL)
        self.assertIsNotNone(rec)
        text = logging_setup._log_file.read_text(encoding='utf-8')
        for needle in ('alice', 'Secret', 'example.com'):
            self.assertNotIn(needle, text)
        self.assertIn('<path:ext=.md>', text)
        self.assertIn('startup_file_queued', text)
        self.assertIn('recent_events', text)
        self.assertNotIn('alice', json.dumps(rec, ensure_ascii=False))

    def test_existing_logs_are_sanitized_once(self):
        log_dir = Path(self.temp_dir)
        raw = {
            'event': 'startup_file_queued',
            'level': 'INFO',
            'context': {'path': SECRET_PATH},
        }
        (log_dir / 'markease.log').write_text(
            json.dumps(raw, ensure_ascii=False) + '\n', encoding='utf-8')
        (log_dir / 'fatal_crash.log').write_text(
            '  File "C:\\Users\\alice\\app\\main.py", line 1 in main\n',
            encoding='utf-8')
        with mock.patch.object(
                logging_setup, '_fatal_raw_dir',
                return_value=log_dir / 'no-raw-staging'):
            logging_setup._sanitize_existing_logs(log_dir)
        self.assertTrue(
            (log_dir / logging_setup._LOG_PRIVACY_MARKER).exists())
        self.assertNotIn(
            'alice',
            (log_dir / 'markease.log').read_text(encoding='utf-8'))
        self.assertNotIn(
            'alice',
            (log_dir / 'fatal_crash.log').read_text(encoding='utf-8'))

    def test_fatal_crash_is_harvested_from_private_staging(self):
        log_dir = Path(self.temp_dir)
        raw_dir = log_dir / 'raw-staging'
        raw_dir.mkdir()
        raw = raw_dir / 'fatal_crash_999999_123.log'
        raw.write_text(
            'Fatal Python error: Segmentation fault\n'
            '  File "C:\\Users\\alice\\app\\main.py", line 1 in main\n',
            encoding='utf-8')
        with mock.patch.object(
                logging_setup, '_fatal_raw_dir', return_value=raw_dir), \
                mock.patch.object(
                    logging_setup, '_pid_is_alive', return_value=False):
            logging_setup._harvest_fatal_crash_logs(log_dir)
        self.assertFalse(raw.exists())
        merged = (log_dir / 'fatal_crash.log').read_text(encoding='utf-8')
        self.assertIn('Fatal crash captured', merged)
        self.assertIn('in main', merged)
        self.assertNotIn('alice', merged)

    def test_fatal_crash_of_live_process_is_not_harvested(self):
        log_dir = Path(self.temp_dir)
        raw_dir = log_dir / 'raw-staging'
        raw_dir.mkdir()
        raw = raw_dir / 'fatal_crash_999999_123.log'
        raw.write_text('pending crash output', encoding='utf-8')
        with mock.patch.object(
                logging_setup, '_fatal_raw_dir', return_value=raw_dir), \
                mock.patch.object(
                    logging_setup, '_pid_is_alive', return_value=True):
            logging_setup._harvest_fatal_crash_logs(log_dir)
        self.assertTrue(raw.exists())
        self.assertFalse((log_dir / 'fatal_crash.log').exists())

    def test_private_staging_is_outside_log_dir(self):
        temp_root = Path(self.temp_dir) / 'system-temp'
        temp_root.mkdir()
        with mock.patch.object(
                logging_setup.tempfile, 'gettempdir',
                return_value=str(temp_root)):
            path = logging_setup._new_fatal_raw_path()
        self.assertIsNotNone(path)
        self.assertTrue(str(path).startswith(str(temp_root)))
        self.assertFalse(
            str(path).startswith(str(Path(self.temp_dir) / 'logs')))


if __name__ == '__main__':
    unittest.main(verbosity=2)
