# -*- coding: utf-8 -*-
"""
MarkEase 主入口（阶段 15 修订：修复启动缓存导致的偶发空白问题）

- 忽略系统 VPN 对 127.0.0.1 的代理
- 禁用 WebView2 后台网络/组件更新/同步（降低 360「BITS 任务」告警概率）
- 前端从 asset server 的 HTTP 地址加载
- background_color 依据主题
- 支持双击 .md / .markdown / .pdf 启动（命令行参数）
- ★ v2.1.3 修订：每次启动使用独立、可写的 WebView2 数据目录
        （修复打包后 WebView2 报 0x800700AA、窗口空白的问题）
- ★ v2.1.1：closing 事件异步通知前端（避免 WebView2 死锁）
- ★ v2.1.1：新增看门狗，窗口未响应超时 → 强制退出
- ★ v2.1.2：新增日志系统（app/logging_setup.py），仅错误/崩溃落盘
- ★ 2026-11-23：WebView2 浏览器进程退出（BrowserProcessExited）后
        自动重建控件并恢复内容，不再整窗永久空白
"""

import os
import sys
import re
import json
import time
import threading
import ctypes

# ============================================================
#  ★ v2.2.0：崩溃恢复 / 守护进程参数（必须早于日志与平台初始化）
# ============================================================
_CRASH_RESTORE_DIR = ''

if __name__ == '__main__':
    try:
        if '--crash-guardian' in sys.argv:
            _i = sys.argv.index('--crash-guardian')
            _sdir = sys.argv[_i + 1] if len(sys.argv) > _i + 1 else ''
            _ppid = sys.argv[_i + 2] if len(sys.argv) > _i + 2 else '0'
            from app.crash_recovery import run_guardian
            sys.exit(run_guardian(_sdir, _ppid))
        if '--crash-restart' in sys.argv:
            _i = sys.argv.index('--crash-restart')
            _CRASH_RESTORE_DIR = (
                sys.argv[_i + 1] if len(sys.argv) > _i + 1 else '')
    except SystemExit:
        raise
    except Exception as _crash_arg_err:
        try:
            print('[MarkEase][crash] arg handling failed: %s'
                  % _crash_arg_err)
        except Exception:
            pass

# ============================================================
#  ★ v2.1.2：日志系统必须在最早期初始化
#     - faulthandler 需在解释器可能崩溃前开启
#     - sys.excepthook / threading.excepthook 需尽早安装
# ============================================================
try:
    from app import logging_setup
except Exception as _logging_import_err:
    logging_setup = None
    _LOGGING_IMPORT_ERROR = _logging_import_err
else:
    _LOGGING_IMPORT_ERROR = None

# ★ 平台层：必须在 import webview 之前导入并初始化
#   Windows 会在这里设置 WEBVIEW2_* 环境变量；macOS / Linux 无操作。
from app.platform import platform


def _read_version_from_version_info():
    """
    从 version_info.txt 读取版本号（与 app/api.py 保持一致的解析逻辑）。
    读取失败返回 '0.0.0'。
    """
    try:
        if getattr(sys, 'frozen', False):
            base = getattr(sys, '_MEIPASS', os.path.dirname(sys.executable))
        else:
            base = os.path.dirname(os.path.abspath(__file__))
        vi_path = os.path.join(base, 'version_info.txt')
        if os.path.exists(vi_path):
            with open(vi_path, 'r', encoding='utf-8') as f:
                txt = f.read()
            m = re.search(
                r"StringStruct\(u'FileVersion',\s*u'([^']+)'\)", txt)
            if m:
                return m.group(1)
    except Exception:
        pass
    return '0.0.0'


def _ui_translation(key, fallback):
    """读取翻译文件（崩溃弹窗等原生 UI 使用）；失败时返回中文兜底。"""
    try:
        if getattr(sys, 'frozen', False):
            base = getattr(sys, '_MEIPASS', os.path.dirname(sys.executable))
        else:
            base = os.path.dirname(os.path.abspath(__file__))

        lang = 'system'
        try:
            settings_path = os.path.join(
                os.path.expanduser('~'), '.markease', 'settings.json')
            with open(settings_path, 'r', encoding='utf-8') as f:
                settings = json.load(f)
            lang = str(settings.get('language') or 'system')
        except Exception:
            pass

        if not lang or lang == 'system':
            try:
                import locale
                lang = locale.getdefaultlocale()[0] or 'zh_CN'
            except Exception:
                lang = 'zh_CN'

        low = str(lang).lower().replace('-', '_')
        if low.startswith(('zh_tw', 'zh_hk', 'zh_hant')):
            code = 'zh_TW'
        elif low.startswith('ja'):
            code = 'ja_JP'
        elif low.startswith('ko'):
            code = 'ko_KR'
        elif low.startswith('en'):
            code = 'en_US'
        else:
            code = 'zh_CN'

        path = os.path.join(base, 'resources', 'translations', f'{code}.json')
        if os.path.exists(path):
            with open(path, 'r', encoding='utf-8') as f:
                data = json.load(f)
            value = data.get(key)
            if value:
                return str(value)
    except Exception:
        pass
    return fallback


# 前端 BUILD_TAG（与 web/js/render.js 保持一致；仅作日志标识）
_RENDER_BUILD_TAG = 'render-v27'


def _init_logging_early():
    """
    最早的日志初始化。放在 import webview 之前。
    """
    if logging_setup is None:
        # 回退：直接 print，至少终端能看到
        try:
            print('[MarkEase] logging_setup import failed: %s'
                  % _LOGGING_IMPORT_ERROR)
        except Exception:
            pass
        return None
    try:
        version = _read_version_from_version_info()
        log_dir = logging_setup.setup_logging(
            version=version, build_tag=_RENDER_BUILD_TAG)
        if log_dir:
            try:
                print('[MarkEase] log dir: %s' % log_dir)
            except Exception:
                pass
        else:
            try:
                print('[MarkEase] log dir unavailable, logging disabled')
            except Exception:
                pass
        return log_dir
    except Exception as e:
        try:
            print('[MarkEase] setup_logging failed: %s' % e)
        except Exception:
            pass
        return None


def _log_event(event, message=None, **context):
    """轻量封装：仅入内存环形缓冲。"""
    if logging_setup is None:
        return
    try:
        logging_setup.record_event(event, message=message, **context)
    except Exception:
        pass


def _log_error(event, message=None, exception=None, **context):
    """写 ERROR 到磁盘。"""
    if logging_setup is None:
        return
    try:
        logging_setup.log_error(event, message=message,
                                exception=exception, **context)
    except Exception:
        pass


def _log_critical(event, message=None, exception=None, **context):
    """写 CRITICAL 到磁盘，并 flush stdout/stderr。"""
    if logging_setup is None:
        return
    try:
        logging_setup.log_critical(event, message=message,
                                   exception=exception, **context)
    except Exception:
        pass


def _hard_exit(code=0):
    """跳过 Python 解释器收尾直接退出。

    macOS 上 webview.start() 返回后，_Py_Finalize 会 join pywebview / PyObjC
    留下的非 daemon 线程，那个线程永远不结束 → 关窗后进程假死 20s+，被系统
    判定 hang。这里刷完日志直接 os._exit，资源清理已在 on_closed / finally
    里完成。
    """
    try:
        import logging
        logging.shutdown()
    except Exception:
        pass
    try:
        sys.stdout.flush()
        sys.stderr.flush()
    except Exception:
        pass
    os._exit(code)


# 早期初始化（在 import webview 之前完成）
_LOG_DIR = _init_logging_early()
_log_event('app_boot_start',
           'MarkEase main entry reached; before importing webview',
           log_dir=str(_LOG_DIR) if _LOG_DIR else '')


# ★★★ 必须在 import webview 之前设置 ★★★
#
#   Windows：WebView2 独立用户数据目录 + 反 360 / VPN 绕过参数；
#   macOS  ：WKWebView 自己管理数据目录；
#   Linux  ：WebKit2GTK 自己管理数据目录。
#   具体实现见 app/platform/{win,mac,linux}.py。
#
_USER_DATA_DIR = platform.prepare_webview_env()
if _USER_DATA_DIR:
    print(f'[MarkEase] webview storage: {_USER_DATA_DIR}')


try:
    import webview
except Exception as _webview_import_err:
    _log_critical('webview_import_failed',
                  'Failed to import pywebview',
                  exception=_webview_import_err)
    raise


def get_base_dir():
    if getattr(sys, 'frozen', False):
        return sys._MEIPASS
    return os.path.dirname(os.path.abspath(__file__))


def get_web_dir():
    return os.path.join(get_base_dir(), 'web')


def get_icon_path():
    """按平台返回图标：Windows .ico / macOS .icns / Linux .png。"""
    return platform.get_icon_path(get_base_dir())


def _bg_for_theme(theme):
    if theme == 'dark':
        return '#1e1e1e'
    return '#f7f7f7'


def _parse_startup_file():
    """从命令行 / 系统打开事件中取待打开文件（平台相关）。"""
    return platform.parse_startup_file(sys.argv)


# 应用正在关闭时，忽略 WebView2 的进程退出事件（避免退出时误 reload / 误报错误）
_APP_SHUTTING_DOWN = False

# WebView2 进程崩溃恢复状态（模块级持有，避免 handler 被 GC）
_WEBVIEW2_RECOVERY_STATE = {
    'installing': False,
    'installed': False,
    'handler': None,
    'core': None,
    'generation': 0,
    'reloads': [],
    'rebuilds': [],
    'rebuilding': False,
    'rebuild_token': None,
}


def _enum_name(value, default='unknown'):
    """把 pythonnet 枚举转成短名称（'Crashed' 而不是全限定名）。"""
    try:
        if value is None:
            return default
        name = str(value)
        return name.rsplit('.', 1)[-1] or default
    except Exception:
        return default


def _webview2_failure_info(args):
    """
    收集 CoreWebView2ProcessFailedEventArgs 的诊断字段。

    WebView2 SDK 1.0.3856 提供：
      ProcessFailedKind / Reason / ExitCode / ProcessDescription /
      FailureSourceModulePath
    Reason 里 Crashed / Terminated / OutOfMemory / ProfileDeleted 等
    可以直接区分“原生崩溃”“被外部杀掉”“显存/内存不足”“profile 被删”。
    """
    info = {}
    try:
        info['kind'] = _enum_name(getattr(args, 'ProcessFailedKind', None))
    except Exception:
        info['kind'] = 'unknown'

    try:
        reason = getattr(args, 'Reason', None)
        if reason is not None:
            info['reason'] = _enum_name(reason)
    except Exception:
        pass

    try:
        code = getattr(args, 'ExitCode', None)
        if code is not None:
            code = int(code)
            info['exit_code'] = code
            info['exit_code_hex'] = '0x%08X' % (code & 0xFFFFFFFF)
    except Exception:
        pass

    try:
        desc = getattr(args, 'ProcessDescription', None)
        if desc:
            info['process_description'] = str(desc)
    except Exception:
        pass

    try:
        module = getattr(args, 'FailureSourceModulePath', None)
        if module:
            info['failure_source_module_path'] = str(module)
    except Exception:
        pass

    return info


def _show_webview2_fatal_dialog(detail=''):
    """WebView2 无法自动恢复时，用系统弹窗告诉用户怎么做（避免“静默空白”）。"""
    message = _ui_translation(
        'webview2_crash_message',
        '界面渲染组件（WebView2）已崩溃，自动恢复失败。\n\n'
        '请关闭本窗口后重新打开文档。已保存到磁盘的内容不会丢失。\n'
    )
    if detail:
        message += '\n' + str(detail) + '\n'
    try:
        import System.Windows.Forms as WinForms
        WinForms.MessageBox.Show(
            message, 'MarkEase',
            WinForms.MessageBoxButtons.OK,
            WinForms.MessageBoxIcon.Error,
        )
    except Exception:
        pass


def _show_webview2_fatal_dialog_async(detail=''):
    """在独立线程弹窗：ProcessFailed 处理器本身就在 UI 线程上，避免重入。"""
    try:
        threading.Thread(
            target=_show_webview2_fatal_dialog,
            args=(detail,),
            daemon=True,
            name='MarkEaseWebView2FatalDialog',
        ).start()
    except Exception:
        pass


def _read_creation_props(control):
    """读取旧 WebView2 控件的 CreationProperties 关键值（必须在 Dispose 之前调用）。"""
    values = {'args': '', 'exe': '', 'user_data': ''}
    if control is None:
        return values
    try:
        props = control.CreationProperties
    except Exception:
        return values
    try:
        values['args'] = str(props.AdditionalBrowserArguments or '')
    except Exception:
        pass
    try:
        values['exe'] = str(props.BrowserExecutableFolder or '')
    except Exception:
        pass
    try:
        values['user_data'] = str(props.UserDataFolder or '')
    except Exception:
        pass
    return values


def _create_rebuilt_webview2_control(window, old_args='', old_exe='',
                                     old_user_data=''):
    """
    按 pywebview 的初始化方式新建一个 WebView2 控件（必须在 UI 线程调用）。

    注意：同一个进程里 WebView2 会复用已经创建过的环境，
    给新控件换一个 UserDataFolder 实际不生效（实测浏览器进程仍用原 profile，
    新目录只会变成空目录）。因此这里沿用 `_USER_DATA_DIR` 原 profile，
    与 Edge 崩溃后重启浏览器进程的行为一致。
    """
    from Microsoft.Web.WebView2.WinForms import (
        CoreWebView2CreationProperties, WebView2,
    )
    from System.Drawing import Color

    props = CoreWebView2CreationProperties()

    user_data = _USER_DATA_DIR or old_user_data
    if user_data:
        try:
            props.UserDataFolder = user_data
        except Exception as e:
            _log_error('webview2_rebuild_profile_failed',
                       'Cannot set UserDataFolder for rebuilt WebView2',
                       exception=e, path=user_data)

    try:
        import webview as _pywebview
        private_mode = bool(_pywebview._state['private_mode'])
    except Exception:
        private_mode = True
    try:
        props.set_IsInPrivateModeEnabled(private_mode)
    except Exception as e:
        _log_event('webview2_rebuild_private_mode_failed',
                   'Cannot set private mode for rebuilt WebView2',
                   error=str(e))

    browser_args = old_args or '--disable-features=ElasticOverscroll'
    try:
        props.AdditionalBrowserArguments = browser_args
    except Exception as e:
        _log_error('webview2_rebuild_args_failed',
                   'Cannot copy AdditionalBrowserArguments',
                   exception=e)

    if old_exe:
        try:
            props.BrowserExecutableFolder = old_exe
        except Exception:
            pass

    control = WebView2()
    control.CreationProperties = props

    try:
        bg = str(getattr(window, 'background_color', '') or '')
        if len(bg) == 7 and bg.startswith('#'):
            control.DefaultBackgroundColor = Color.FromArgb(
                255, int(bg[1:3], 16), int(bg[3:5], 16), int(bg[5:7], 16))
    except Exception:
        pass

    return control


def _bind_process_failed_to_core(core):
    """
    给当前 CoreWebView2 绑定一个“这一代”的 ProcessFailed 处理器。

    每次重建都会递增 generation；旧 core 上残留的处理器在收到事件时
    会因 generation 不匹配而直接忽略，避免旧控件 Dispose 时再次触发
    一次多余的控件重建（曾导致 5 分钟内连续重建两次）。
    """
    state = _WEBVIEW2_RECOVERY_STATE
    if core is None:
        return False
    if state.get('core') is core:
        return True

    window = state.get('window')
    api = state.get('api')
    if window is None or api is None:
        return False

    generation = int(state.get('generation', 0)) + 1
    handler = _make_webview2_process_failed_handler(window, api, generation)

    try:
        core.ProcessFailed += handler
        state['core'] = core
        state['handler'] = handler
        state['generation'] = generation
        _log_event('webview2_recovery_bound',
                   'WebView2 ProcessFailed handler bound to core',
                   generation=generation)
        print('[MarkEase][webview2] ProcessFailed handler bound (generation=%d)'
              % generation)
        return True
    except Exception as e:
        _log_error('webview2_recovery_bind_failed',
                   'Failed to bind ProcessFailed to CoreWebView2',
                   exception=e)
        return False


def _rebuild_webview2_on_ui(window, api, reason='unknown'):
    """
    在现有窗口里重建 WebView2 控件。

    BrowserProcessExited 之后 CoreWebView2 已经不可用，Reload() 无法恢复，
    窗口会永久空白（v2.1.4 只记录了日志）。这里换一个新控件、重新挂上
    pywebview 的事件，再导航到同一个 URL；前端启动后会调用
    take_recovery_state() 把后端保存的内容恢复回来。
    """
    state = _WEBVIEW2_RECOVERY_STATE

    try:
        form = window.native
    except Exception:
        form = None

    try:
        if form is None:
            raise RuntimeError('window.native is gone')

        try:
            disposed = bool(form.IsDisposed)
        except Exception:
            disposed = False
        if disposed:
            raise RuntimeError('window is disposed')

        try:
            closed = bool(window.events.closed.is_set())
        except Exception:
            closed = False
        if closed:
            raise RuntimeError('window already closed')

        browser = getattr(form, 'browser', None)
        if browser is None:
            raise RuntimeError('pywebview EdgeChrome is not available')

        old_control = getattr(browser, 'webview', None)
        old_values = _read_creation_props(old_control)

        # 1) 先彻底摘掉、释放已失效的旧控件：
        #    同一进程里 WebView2 会复用已有环境，旧 core / 旧控件必须在本步
        #    释放干净，否则新控件会和“垂死”的旧环境共用同一个浏览器进程，
        #    可能刚恢复就再次 ProcessFailed。
        if old_control is not None:
            try:
                form.Controls.Remove(old_control)
            except Exception:
                pass
            try:
                old_control.Dispose()
            except Exception as e:
                _log_error('webview2_rebuild_old_dispose_failed',
                           'Disposing failed WebView2 control raised',
                           exception=e)
        try:
            state['core'] = None
        except Exception:
            pass

        # 2) 建新控件（沿用原 profile / 浏览器参数）
        browser_args = old_values.get('args', '')
        # ★ v2.2.2：短时间内再次崩溃时，第二次重建起关闭 GPU 合成，
        #   规避部分显卡驱动 / WebView2 组合下的 browser process 访问冲突。
        try:
            rebuild_count = len(state.get('rebuilds') or [])
        except Exception:
            rebuild_count = 1
        if rebuild_count >= 2:
            extra = '--disable-gpu --disable-gpu-compositing'
            if '--disable-gpu' not in (browser_args or ''):
                browser_args = ((browser_args or '') + ' ' + extra).strip()
                print('[MarkEase][webview2] rebuild with GPU disabled '
                      '(repeated crash fallback)')
                _log_event('webview2_rebuild_gpu_fallback',
                           'Rebuilding WebView2 with GPU disabled after repeated crash',
                           rebuild_count=rebuild_count, reason=reason)
        new_control = _create_rebuilt_webview2_control(
            window, browser_args, old_values.get('exe', ''),
            old_values.get('user_data', ''))

        # 3) 新控件 + pywebview 的全部事件
        new_control.CoreWebView2InitializationCompleted += browser.on_webview_ready
        new_control.NavigationStarting += browser.on_navigation_start
        new_control.NavigationCompleted += browser.on_navigation_completed
        new_control.WebMessageReceived += browser.on_script_notify

        import System.Windows.Forms as WinForms
        new_control.Dock = WinForms.DockStyle.Fill
        form.Controls.Add(new_control)
        new_control.BringToFront()

        # 4) pywebview / 应用侧持有的引用全部指向新控件
        browser.webview = new_control
        form.webview = new_control

        def _on_init(sender, args):
            ok = False
            try:
                ok = bool(args.IsSuccess)
            except Exception:
                ok = False

            if not ok:
                state['rebuilding'] = False
                try:
                    init_exc = args.InitializationException
                except Exception:
                    init_exc = None
                print('[MarkEase][webview2] rebuilt control failed to initialize')
                _log_critical('webview2_rebuild_init_failed',
                              'Rebuilt WebView2 control failed to initialize',
                              reason=reason,
                              error=str(init_exc) if init_exc else '')
                _show_webview2_fatal_dialog_async(
                    (_ui_translation('webview2_error_prefix', '错误：') +
                     str(init_exc)) if init_exc else '')
                return

            try:
                if not _bind_process_failed_to_core(sender.CoreWebView2):
                    print('[MarkEase][webview2] rebuild: ProcessFailed NOT bound')
                    _log_error('webview2_rebuild_bind_not_bound',
                               'ProcessFailed handler was not bound after rebuild',
                               reason=reason)
            except Exception as e:
                _log_error('webview2_rebuild_bind_failed',
                           'Binding ProcessFailed after rebuild raised',
                           exception=e)

            state['rebuilding'] = False
            print('[MarkEase][webview2] control rebuilt; reloading page')
            _log_event('webview2_rebuild_init_ok',
                       'WebView2 control rebuilt; page reloading',
                       reason=reason)

        new_control.CoreWebView2InitializationCompleted += _on_init
        # 双保险：导航前确保恢复标记已置位（正常路径在 _schedule 里已置位）
        try:
            api._recovery_pending = True
        except Exception:
            pass

        print('[MarkEase][webview2] rebuilding control after %s' % reason)
        _log_event('webview2_rebuild_started',
                   'Rebuilding WebView2 control', reason=reason)
        new_control.EnsureCoreWebView2Async(None)
    except Exception as e:
        state['rebuilding'] = False
        print(f'[MarkEase][webview2] rebuild failed: {e}')
        _log_critical('webview2_rebuild_failed',
                      'Failed to rebuild WebView2 control',
                      exception=e, reason=reason)
        _show_webview2_fatal_dialog(
            _ui_translation('webview2_error_prefix', '错误：') + str(e))


def _schedule_webview2_rebuild(window, api, reason='unknown'):
    """安排一次控件重建（限频 3 次/5 分钟，且同一时间只允许一次）。"""
    if _APP_SHUTTING_DOWN:
        return False

    state = _WEBVIEW2_RECOVERY_STATE
    now = time.monotonic()
    state['rebuilds'] = [t for t in state['rebuilds'] if now - t < 300.0]

    if state.get('rebuilding'):
        _log_event('webview2_rebuild_skipped',
                   'WebView2 rebuild already in progress', reason=reason)
        return False

    if len(state['rebuilds']) >= 3:
        print('[MarkEase][webview2] too many rebuilds, stop')
        _log_error('webview2_rebuild_gave_up',
                   'WebView2 failed repeatedly; not rebuilding again',
                   reason=reason,
                   rebuilds_within_300s=len(state['rebuilds']))
        _show_webview2_fatal_dialog_async(
            _ui_translation('webview2_multiple_crash', '界面组件多次崩溃。'))
        return False

    state['rebuilding'] = True
    state['rebuild_token'] = now
    state['rebuilds'].append(now)

    # reload / 重建后前端都会调用 take_recovery_state 恢复最新内容
    try:
        api._recovery_pending = True
    except Exception:
        pass

    token = now

    def _watchdog():
        time.sleep(25.0)
        try:
            if (state.get('rebuilding') and
                    state.get('rebuild_token') == token):
                state['rebuilding'] = False
                print('[MarkEase][webview2] rebuild timed out')
                _log_critical('webview2_rebuild_timeout',
                              'WebView2 control rebuild timed out',
                              reason=reason)
                _show_webview2_fatal_dialog(
                    _ui_translation('webview2_init_timeout', '界面组件初始化超时。'))
        except Exception:
            pass

    def _worker():
        # 等浏览器进程及其子进程真正退出、profile 锁释放后再建新控件
        time.sleep(1.2)

        def _do_rebuild():
            _rebuild_webview2_on_ui(window, api, reason=reason)

        try:
            from System import Action
            window.native.Invoke(Action(_do_rebuild))
        except Exception as e:
            state['rebuilding'] = False
            print(f'[MarkEase][webview2] rebuild attach failed: {e}')
            _log_error('webview2_rebuild_attach_failed',
                       'Failed to marshal WebView2 rebuild to UI thread',
                       exception=e)
            _show_webview2_fatal_dialog(
                _ui_translation('webview2_error_prefix', '错误：') + str(e))

    threading.Thread(target=_worker, daemon=True,
                     name='MarkEaseWebView2Rebuild').start()
    threading.Thread(target=_watchdog, daemon=True,
                     name='MarkEaseWebView2RebuildWatchdog').start()

    print('[MarkEase][webview2] rebuild scheduled after %s' % reason)
    _log_event('webview2_rebuild_scheduled',
               'Scheduled WebView2 control rebuild', reason=reason)
    return True


def _make_webview2_process_failed_handler(window, api, generation=0):
    """构造某一代 CoreWebView2 的 ProcessFailed 处理器。"""

    def on_process_failed(sender, args):
        try:
            if _APP_SHUTTING_DOWN:
                return

            state = _WEBVIEW2_RECOVERY_STATE
            if generation != int(state.get('generation', 0)):
                # 旧 core（已被重建替换）迟到的 ProcessFailed：忽略
                print('[MarkEase][webview2] stale ProcessFailed ignored '
                      '(generation=%s, current=%s)'
                      % (generation, int(state.get('generation', 0))))
                _log_event('webview2_stale_process_failed',
                           'Ignoring ProcessFailed from a retired WebView2 core',
                           generation=generation,
                           current_generation=int(state.get('generation', 0)))
                return

            info = _webview2_failure_info(args)
            kind = info.get('kind', 'unknown')

            print('[MarkEase][webview2] process failed: %s reason=%s exit=%s'
                  % (kind, info.get('reason', '?'),
                     info.get('exit_code_hex', '?')))
            _log_error('webview2_process_failed',
                       'WebView2 process failed', **info)

            # ★ 浏览器进程退出：CoreWebView2 已不可用，Reload 无效，
            #   必须重建控件才能恢复（否则整窗永久空白）。
            if kind == 'BrowserProcessExited':
                _log_error('webview2_browser_process_exited',
                           'WebView2 browser process exited; rebuilding control',
                           **info)
                _schedule_webview2_rebuild(window, api, reason=kind)
                return

            # 只有真正会让内容区空白的进程类型才自动 reload
            recoverable = (
                'RenderProcessExited',
                'RenderProcessUnresponsive',
                'GpuProcessExited',
            )
            if kind not in recoverable:
                _log_event('webview2_process_failed_ignored',
                           'Non-recoverable WebView2 process failure kind',
                           **info)
                return

            now = time.monotonic()
            state = _WEBVIEW2_RECOVERY_STATE
            state['reloads'] = [
                t for t in state['reloads'] if now - t < 60.0
            ]
            if len(state['reloads']) >= 3:
                print('[MarkEase][webview2] recovery: too many reloads, '
                      'falling back to control rebuild')
                _log_error('webview2_recovery_gave_up',
                           'WebView2 crashed repeatedly; stop auto reload',
                           reloads_within_60s=len(state['reloads']),
                           **info)
                _schedule_webview2_rebuild(window, api, reason=kind)
                return
            state['reloads'].append(now)

            try:
                # 标记恢复：reload 后前端会调用 take_recovery_state 恢复内容
                try:
                    api._recovery_pending = True
                except Exception:
                    pass
                sender.Reload()
                print(f'[MarkEase][webview2] reloaded after {kind}')
                _log_event('webview2_reload_after_failure',
                           'WebView2 reloaded after process failure',
                           kind=kind,
                           reload_count=len(state['reloads']))
            except Exception as e:
                print(f'[MarkEase][webview2] reload failed: {e}')
                _log_error('webview2_reload_failed',
                           'Reload after WebView2 process failure raised',
                           exception=e, **info)
                # Reload 都失败了，说明控件已不可用，只能重建
                _schedule_webview2_rebuild(window, api, reason=kind)
        except Exception as e:
            _log_error('webview2_process_failed_handler_raised',
                       'ProcessFailed handler raised',
                       exception=e)

    return on_process_failed


def _install_webview2_process_failed_recovery(window, api):
    """
    监听 WebView2 的 ProcessFailed 事件。

    背景：WebView2 的 renderer / GPU 进程偶发崩溃时，WinForms 窗口仍然存在，
    但 WebView2 内容区会永久空白，Python 侧没有任何异常。用户关闭重开才恢复。
    - renderer / GPU 失效 → 自动 Reload（限频），并由前端恢复内容；
    - 浏览器进程退出（BrowserProcessExited）→ 重建 WebView2 控件；
    - 重建失败 → 系统弹窗提示，绝不留下“静默空白窗口”。
    """
    state = _WEBVIEW2_RECOVERY_STATE
    if state.get('installed') or state.get('installing'):
        return
    state['installing'] = True
    state['window'] = window
    state['api'] = api

    def _attach_on_ui():
        try:
            native = window.native
            wv = getattr(native, 'webview', None)
            core = getattr(wv, 'CoreWebView2', None) if wv is not None else None
        except Exception as e:
            state['installing'] = False
            print(f'[MarkEase][webview2] recovery: cannot access core: {e}')
            _log_error('webview2_recovery_core_failed',
                       'Cannot access WebView2 CoreWebView2',
                       exception=e)
            return

        if core is None:
            state['installing'] = False
            print('[MarkEase][webview2] recovery: CoreWebView2 is None')
            _log_error('webview2_recovery_core_none',
                       'CoreWebView2 is None; skip crash recovery')
            return

        try:
            if not _bind_process_failed_to_core(core):
                raise RuntimeError('bind returned False')
            state['installed'] = True
            state['installing'] = False
            print('[MarkEase][webview2] crash recovery installed')
            _log_event('webview2_recovery_installed',
                       'WebView2 ProcessFailed recovery installed')
        except Exception as e:
            state['installing'] = False
            print(f'[MarkEase][webview2] recovery install failed: {e}')
            _log_error('webview2_recovery_install_failed',
                       'Failed to subscribe WebView2 ProcessFailed',
                       exception=e)

    def _attach():
        try:
            from System import Action
            window.native.Invoke(Action(_attach_on_ui))
        except Exception as e:
            state['installing'] = False
            print(f'[MarkEase][webview2] recovery attach failed: {e}')
            _log_error('webview2_recovery_attach_failed',
                       'Failed to marshal recovery attach to UI thread',
                       exception=e)

    threading.Thread(target=_attach, daemon=True,
                     name='MarkEaseWebView2Recovery').start()


def _run_net_test():
    """无窗口自检：走一次网络图片代理，验证 HTTPS/CA 是否正常。"""
    url = 'https://www.python.org/static/img/python-logo.png'
    try:
        from app.asset_server import _proxy_download
        data, content_type = _proxy_download(url)
        print('[MarkEase][net-test] ok bytes=%d type=%s'
              % (len(data), content_type))
        return bool(data)
    except Exception as e:
        print('[MarkEase][net-test] failed: %s: %s'
              % (type(e).__name__, e))
        return False


def _run_self_test():
    """无窗口自检：验证平台层、资源与业务模块可导入。

    供 CI 在三平台上执行 ``MarkEase --self-test``；不创建窗口、不启动服务。
    """
    import json

    result = {
        'ok': False,
        'platform': platform.name,
        'python': sys.version.split()[0],
        'version': _read_version_from_version_info(),
        'gui': platform.webview_gui(),
        'frozen': bool(getattr(sys, 'frozen', False)),
    }
    try:
        result['web_dir'] = get_web_dir()
        result['web_index'] = os.path.isfile(
            os.path.join(get_web_dir(), 'index.html'))
        result['icon'] = get_icon_path() or ''
        result['pdf_export'] = bool(platform.supports_pdf_export())

        # 业务模块导入检查（不构造 Api，避免启动 HTTP 服务）
        import app.api  # noqa: F401
        import app.asset_server  # noqa: F401
        import app.image_picker  # noqa: F401
        import converters.html_exporter  # noqa: F401
        import converters.html_importer  # noqa: F401
        import converters.pdf_importer  # noqa: F401
        import webview  # noqa: F401
        try:
            from importlib.metadata import version as _pkg_version
            result['webview_version'] = _pkg_version('pywebview')
        except Exception:
            result['webview_version'] = ''
        result['ok'] = bool(result['web_index'])
    except Exception as e:
        result['error'] = '%s: %s' % (type(e).__name__, e)

    print('[MarkEase][self-test] ' + json.dumps(result, ensure_ascii=False))
    return bool(result['ok'])


def _start_ui_test(window):
    """轮询前端真实状态并退出（CI 冒烟测试用）。

    输出一行 JSON：初始化阶段、工具栏按钮数、CodeMirror 是否创建、JS 错误。
    退出码：0 正常；3 初始化失败。这样 macOS / Linux 的空白窗口问题
    在 CI 日志里可以直接定位。
    """
    import json as _json

    def _worker():
        # 等页面真正加载完成再 evaluate，避免在 WebKit 加载期间反复调用
        try:
            window.events.loaded.wait(30)
        except Exception:
            time.sleep(2)

        # conflictModalVisible：验证"拖拽同名图片冲突弹窗"真的能显示。
        # 该弹窗在 index.html 里带 inline style="display:none"，历史上只
        # remove 了 .hidden 类，弹窗永远不显示（macOS 上表现为拖入同名
        # 图片毫无反应）。这里顺手做一次可见性回归。
        script = r"""(function(){try{
var m=document.getElementById('menubar');var s=m?getComputedStyle(m):null;
var conflict=(function(){try{
  if(typeof window.__mkTestDragConflictModal!=='function')return 'no-hook';
  return window.__mkTestDragConflictModal();}catch(e){return 'err:'+e;}})();
return JSON.stringify({initialized:!!window.__markEaseInitialized,initStage:window.__mkInitStage||'',initError:window.__mkInitError||null,toolbarButtons:document.querySelectorAll('#toolbar .tb-btn').length,editorReady:!!document.querySelector('.cm-editor'),previewReady:!!document.getElementById('preview'),menubarVisible:!!(s&&s.display!=='none'&&s.visibility!=='hidden'),nativeMenuExpected:document.documentElement.classList.contains('platform-mac'),readyState:document.readyState,hasApi:!!(window.pywebview&&window.pywebview.api),conflictModalVisible:conflict,syncAnchors:(window.__mkSyncDebug?window.__mkSyncDebug().anchors:-1),anchorSelfTest:(window.__mkAnchorSelfTest?window.__mkAnchorSelfTest():null),syncSelfTest:(window.__mkSyncSelfTest?window.__mkSyncSelfTest():null),overlayScrollbars:(function(){try{var t=document.querySelectorAll('.mk-vscroll');if(t.length<2)return 0;var cs=getComputedStyle(t[0]);return (cs.position==='absolute'&&cs.width!=='0px')?t.length:0;}catch(e){return -1;}})()});}catch(e){return JSON.stringify({fatal:String(e)});}})()"""

        deadline = time.time() + 30.0
        data = {}
        while True:
            try:
                raw = window.run_js(script)
                if isinstance(raw, str):
                    data = _json.loads(raw)
                elif isinstance(raw, dict):
                    data = raw
            except Exception as e:
                data = {'error': '%s: %s' % (type(e).__name__, e)}

            toolbar = int(data.get('toolbarButtons') or 0)
            if data.get('initError') or data.get('initStage') == 'failed':
                break
            if data.get('initialized') and toolbar > 0 and \
                    data.get('editorReady'):
                break
            if time.time() >= deadline:
                break
            time.sleep(0.5)

        print('[MarkEase][ui-test] ' + _json.dumps(data, ensure_ascii=False))
        try:
            window.destroy()
        except Exception:
            pass
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:
            pass

        ok = (bool(data.get('initialized')) and
              int(data.get('toolbarButtons') or 0) > 0 and
              bool(data.get('editorReady')) and
              data.get('conflictModalVisible') is True and
              int(data.get('overlayScrollbars') or 0) >= 2 and
              int((data.get('anchorSelfTest') or {}).get('count') or 0) >= 2 and
              not data.get('initError'))
        os._exit(0 if ok else 3)

    threading.Thread(target=_worker, daemon=True,
                     name='MarkEaseUITest').start()


def _start_pdf_test(window, api, out_path):
    """CI 用：加载一段样例 Markdown 并实际导出 PDF。"""
    import json as _json

    def _worker():
        try:
            window.events.loaded.wait(30)
        except Exception:
            time.sleep(2)

        deadline = time.time() + 20.0
        while time.time() < deadline:
            try:
                stage = window.run_js(
                    'window.__mkInitStage || "none"')
            except Exception:
                stage = 'none'
            if stage in ('done', 'failed'):
                break
            time.sleep(0.5)

        md = ('# PDF Test\n\n'
              'Hello **MarkEase** 中文测试。\n\n'
              '- one\n- two\n\n'
              '> quote line\n\n')
        # 足够长，确保触发多页导出（分页是否正确）
        paragraph = ('这是用于验证 PDF 分页的段落。MarkEase 应该把内容'
                     '排成多页，而不是一张很长的单页。\n\n')
        md += paragraph * 40
        try:
            window.run_js(
                'window.MKTestLoad && window.MKTestLoad(%s)'
                % _json.dumps(md))
        except Exception as e:
            print(f'[MarkEase][pdf-test] load content failed: {e}')
        time.sleep(1.0)

        result = {}
        try:
            result = api._export_pdf_to_path(md, out_path)
        except Exception as e:
            result = {'ok': False, 'error': '%s: %s'
                                          % (type(e).__name__, e)}

        print('[MarkEase][pdf-test] '
              + _json.dumps(result, ensure_ascii=False))
        if result.get('ok') and int(result.get('pages') or 0) < 2:
            result = {'ok': False,
                      'error': 'PDF did not paginate (pages < 2)',
                      'pages': result.get('pages')}
            print('[MarkEase][pdf-test] ' + _json.dumps(result))
        try:
            window.destroy()
        except Exception:
            pass
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:
            pass
        os._exit(0 if result.get('ok') else 3)

    threading.Thread(target=_worker, daemon=True,
                     name='MarkEasePdfTest').start()


def _start_close_test(window):
    """macOS 专用：模拟「不保存/保存后关闭」，验证 force_close 能正常退出。"""
    def _worker():
        try:
            window.events.loaded.wait(20)
        except Exception:
            pass
        time.sleep(2)
        try:
            window.run_js(
                "window.pywebview && window.pywebview.api && "
                "window.pywebview.api.force_close()")
        except Exception as e:
            print(f'[MarkEase][close-test] force_close dispatch failed: {e}')
            os._exit(4)
        # force_close 内部 0.15s 后 os._exit(0)；这里超时则判定失败
        time.sleep(10)
        print('[MarkEase][close-test] TIMEOUT: process did not exit')
        os._exit(3)

    threading.Thread(target=_worker, daemon=True,
                     name='MarkEaseCloseTest').start()


def _start_quit_test(window):
    """CI：模拟正常关窗（不调用 force_close），验证进程能自行退出。

    旧版在 webview.start() 返回后卡在 _Py_Finalize 的线程 join 上，
    macOS 会报 hang；这个用例专门盯这条关机路径。
    """
    def _worker():
        try:
            window.events.loaded.wait(20)
        except Exception:
            pass
        time.sleep(2)
        try:
            window.destroy()
        except Exception as e:
            print(f'[MarkEase][quit-test] destroy failed: {e}')
            os._exit(4)
        # 正常情况下 main() 收尾后 os._exit(0)，不会走到这里
        time.sleep(20)
        print('[MarkEase][quit-test] TIMEOUT: process did not exit')
        os._exit(3)

    threading.Thread(target=_worker, daemon=True,
                     name='MarkEaseQuitTest').start()


def _start_find_test(window):
    """CI/本地冒烟：打开查找栏，检查默认右上角及拖动边界。"""
    import json as _json

    probe = (
        "JSON.stringify((function(){"
        "var b=document.getElementById('findbar');"
        "var r=b.getBoundingClientRect();"
        "var t=document.getElementById('toolbar').getBoundingClientRect();"
        "var s=document.getElementById('statusbar').getBoundingClientRect();"
        "return {visible:!b.classList.contains('hidden'),"
        "top:r.top,left:r.left,right:r.right,bottom:r.bottom,"
        "toolbarBottom:t.bottom,statusTop:s.top,"
        "vw:window.innerWidth,vh:window.innerHeight};"
        "})())"
    )

    def _worker():
        try:
            window.events.loaded.wait(20)
        except Exception:
            pass
        time.sleep(2)
        try:
            window.run_js("window.FindBar && window.FindBar.open(false)")
            time.sleep(0.4)
            raw = window.run_js(probe)
            data = _json.loads(raw) if isinstance(raw, str) else raw
            print(f'[MarkEase][find-test] default: {data}')
            ok = bool(data.get('visible')) and \
                data['top'] >= data['toolbarBottom'] - 1 and \
                data['bottom'] <= data['statusTop'] + 1 and \
                data['right'] <= data['vw'] + 1 and data['left'] >= -1
            if not ok:
                print('[MarkEase][find-test] default position out of bounds')
                os._exit(3)

            drag = (
                "JSON.stringify((function(){"
                "var b=document.getElementById('findbar');"
                "function ev(type,x,y){b.dispatchEvent(new PointerEvent(type,{"
                "bubbles:true,cancelable:true,pointerId:1,pointerType:'mouse',"
                "button:0,clientX:x,clientY:y}));}"
                "ev('pointerdown',400,300);"
                "ev('pointermove',10,10);"
                "ev('pointerup',10,10);"
                "var r=b.getBoundingClientRect();"
                "var t=document.getElementById('toolbar').getBoundingClientRect();"
                "return {top:r.top,left:r.left,"
                "toolbarBottom:t.bottom,vw:window.innerWidth};"
                "})())"
            )
            raw = window.run_js(drag)
            moved = _json.loads(raw) if isinstance(raw, str) else raw
            print(f'[MarkEase][find-test] dragged: {moved}')
            ok = moved['top'] >= moved['toolbarBottom'] - 1 and \
                moved['left'] >= -1 and moved['left'] <= moved['vw'] + 1
            os._exit(0 if ok else 3)
        except Exception as e:
            print(f'[MarkEase][find-test] failed: {e}')
            os._exit(4)

    threading.Thread(target=_worker, daemon=True,
                     name='MarkEaseFindTest').start()


def _start_open_file_test(window, path):
    """macOS：验证 open-file delegate -> watcher -> 前端打开链路。"""
    def _worker():
        try:
            window.events.loaded.wait(20)
        except Exception:
            pass
        time.sleep(1.5)
        try:
            import AppKit
            delegate = AppKit.NSApplication.sharedApplication().delegate()
            responds = bool(delegate.respondsToSelector_(
                b'application:openFile:'))
            if not responds or not hasattr(delegate,
                                           'application_openFile_'):
                print('[MarkEase][open-file-test] delegate method missing '
                      f'(responds={responds})')
                os._exit(3)
            accepted = bool(delegate.application_openFile_(None, path))
            time.sleep(2.5)
            shown = window.run_js(
                "(document.getElementById('file-path') || {}).textContent "
                "|| ''")
            print(f'[MarkEase][open-file-test] accepted={accepted} '
                  f'path={path} shown={shown}')
            ok = accepted and os.path.basename(path) in str(shown)
            os._exit(0 if ok else 3)
        except Exception as e:
            print(f'[MarkEase][open-file-test] failed: {e}')
            os._exit(4)

    threading.Thread(target=_worker, daemon=True,
                     name='MarkEaseOpenFileTest').start()


def _run_pdf_check(pdf_path):
    """校验导出的 PDF 是否符合统一的 A4 + Word 边距。"""
    import json as _json

    target_w, target_h = 595.28, 841.89
    target_left, target_top = 89.86, 72.0
    tol = 5.0
    result = {'ok': False, 'path': pdf_path}
    try:
        import pymupdf
    except Exception as e:
        result['error'] = f'pymupdf unavailable: {e}'
        print('[MarkEase][pdf-check] ' + _json.dumps(result, ensure_ascii=False))
        return 2
    try:
        doc = pymupdf.open(pdf_path)
        if doc.page_count == 0:
            result['error'] = 'empty pdf'
            print('[MarkEase][pdf-check] ' + _json.dumps(result, ensure_ascii=False))
            return 1
        page = doc[0]
        rects = []
        for b in page.get_text('blocks'):
            rects.append(pymupdf.Rect(b[0], b[1], b[2], b[3]))
        for info in page.get_image_info():
            if info.get('bbox'):
                rects.append(pymupdf.Rect(info['bbox']))
        # 代码块/表格背景等矢量的边界同样算内容（忽略铺满整页的底色）
        try:
            page_area = abs(page.rect.width * page.rect.height) or 1.0
            for d in page.get_drawings():
                r = d.get('rect')
                if r is None:
                    continue
                if abs(r.width * r.height) > page_area * 0.9:
                    continue
                rects.append(pymupdf.Rect(r))
        except Exception:
            pass
        if not rects:
            result['error'] = 'no content on first page'
            print('[MarkEase][pdf-check] ' + _json.dumps(result, ensure_ascii=False))
            return 1
        box = rects[0]
        for r in rects[1:]:
            box |= r
        # 逐页确认不是空白（文字或图片至少有一项）
        empty_pages = []
        for idx in range(doc.page_count):
            pg = doc[idx]
            chars = 0
            try:
                chars = len((pg.get_text('text') or '').strip())
            except Exception:
                chars = 0
            imgs = 0
            try:
                imgs = len(pg.get_image_info() or [])
            except Exception:
                imgs = 0
            if chars == 0 and imgs == 0:
                empty_pages.append(idx + 1)

        measured = {
            'width': round(page.rect.width, 2),
            'height': round(page.rect.height, 2),
            'left': round(box.x0, 2),
            'top': round(box.y0, 2),
            'right': round(page.rect.width - box.x1, 2),
            'pages': doc.page_count,
        }
        result.update(measured)
        problems = []
        if abs(measured['width'] - target_w) > tol:
            problems.append('page width')
        if abs(measured['height'] - target_h) > tol:
            problems.append('page height')
        if abs(measured['left'] - target_left) > tol:
            problems.append('left margin')
        if abs(measured['top'] - target_top) > tol:
            problems.append('top margin')
        if empty_pages:
            problems.append('blank pages %s' % empty_pages)
        if problems:
            result['error'] = 'mismatch: ' + ', '.join(problems)
        else:
            result['ok'] = True
        print('[MarkEase][pdf-check] ' + _json.dumps(result, ensure_ascii=False))
        return 0 if result['ok'] else 1
    except Exception as e:
        result['error'] = str(e)
        print('[MarkEase][pdf-check] ' + _json.dumps(result, ensure_ascii=False))
        return 1


def main():
    if '--pdf-check' in sys.argv:
        _idx = sys.argv.index('--pdf-check')
        _path = (sys.argv[_idx + 1] if len(sys.argv) > _idx + 1 else '')
        sys.exit(_run_pdf_check(_path))

    _log_event('main_enter', 'main() started',
               argv_count=len(sys.argv))
    if _CRASH_RESTORE_DIR:
        _log_event('crash_restart_enter',
                   'Starting app from crash recovery',
                   session_dir=_CRASH_RESTORE_DIR)

    web_dir = get_web_dir()
    index_path = os.path.join(web_dir, 'index.html')
    if not os.path.exists(index_path):
        print(f"错误：找不到 {index_path}")
        _log_critical('index_html_missing',
                      'web/index.html not found; cannot start',
                      index_path=index_path,
                      web_dir=web_dir)
        sys.exit(1)

    _log_event('web_dir_resolved', 'web directory resolved',
               web_dir=web_dir)

    try:
        from app.api import Api
    except Exception as e:
        _log_critical('api_import_failed',
                      'Failed to import app.api.Api',
                      exception=e)
        raise

    try:
        api = Api(web_dir, recovery_dir=_CRASH_RESTORE_DIR or None)
    except Exception as e:
        _log_critical('api_init_failed',
                      'Failed to construct Api instance',
                      exception=e)
        raise

    # ★ v2.2.0：启动独立守护进程（测试模式不启动，避免测试退出后自动重启）
    _is_test_mode = any(flag in sys.argv for flag in (
        '--ui-test', '--pdf-test', '--close-test', '--quit-test',
        '--find-test', '--open-file-test', '--ime-test', '--net-test',
        '--self-test', '--pdf-check'))
    if not _is_test_mode:
        try:
            api.start_crash_guardian()
        except Exception as e:
            _log_error('start_crash_guardian_failed',
                       'start_crash_guardian raised in main',
                       exception=e)

    # 解析命令行传入的文件（双击 .md 场景）
    startup_file = platform.parse_startup_file(sys.argv)
    if startup_file:
        print(f'[MarkEase] startup file: {startup_file}')
        _log_event('startup_file_detected',
                   'Startup file parsed from argv',
                   path=startup_file)
        try:
            api.set_startup_file(startup_file)
        except Exception as e:
            print(f'[MarkEase] set_startup_file failed: {e}')
            _log_error('startup_file_set_failed',
                       'api.set_startup_file raised',
                       exception=e, path=startup_file)

    try:
        theme = api._settings.get('theme', 'system')
    except Exception as e:
        theme = 'system'
        _log_error('theme_read_failed',
                   'Failed to read theme from settings',
                   exception=e)
    bg = _bg_for_theme(theme)

    url = f'http://127.0.0.1:{api._asset_port}/web/index.html'
    _log_event('asset_url_ready', 'asset server URL ready',
               url=url, port=api._asset_port)

    platform.init_app_integration()

    # 恢复上次窗口大小（Deepin 等高分屏环境首次默认窗口可能偏小）
    win_w, win_h = 1200, 800
    try:
        saved_w = int(api._settings.get('window_width', 1200))
        saved_h = int(api._settings.get('window_height', 800))
        if saved_w >= 800 and saved_h >= 600:
            win_w, win_h = saved_w, saved_h
    except Exception:
        pass

    kwargs = dict(
        title='MarkEase',
        url=url,
        js_api=api,
        width=win_w,
        height=win_h,
        min_size=(800, 600),
    )

    try:
        window = webview.create_window(background_color=bg, **kwargs)
    except TypeError:
        _log_event('create_window_retry',
                   'background_color kwarg not supported; retrying without it')
        try:
            window = webview.create_window(**kwargs)
        except Exception as e:
            _log_critical('create_window_failed',
                          'webview.create_window failed',
                          exception=e)
            raise
    except Exception as e:
        _log_critical('create_window_failed',
                      'webview.create_window failed',
                      exception=e)
        raise

    api.set_window(window)

    # macOS Cmd+Q / 关闭最后窗口：先标记正常退出，避免崩溃守护进程误重启
    if platform.is_macos and hasattr(platform, 'set_terminate_callback'):
        def _mac_allow_terminate():
            try:
                if api._force_close or not api._is_dirty:
                    api.mark_clean_exit()
                    return True
            except Exception as e:
                _log_error('mac_terminate_mark_clean_failed',
                           'mark_clean_exit in terminate callback failed',
                           exception=e)
            # 有未保存内容：取消本次系统退出，异步让前端弹出保存对话框。
            # 用户选择保存 / 不保存后，前端会调用 force_close() 正常退出。
            try:
                def _ask_frontend():
                    time.sleep(0.1)
                    try:
                        window.evaluate_js(
                            'window.onCloseRequested && '
                            'window.onCloseRequested()')
                    except Exception as exc:
                        _log_error('mac_terminate_prompt_failed',
                                   'onCloseRequested dispatch failed in '
                                   'terminate callback',
                                   exception=exc)

                threading.Thread(target=_ask_frontend, daemon=True,
                                 name='MarkEaseMacQuitPrompt').start()
            except Exception as e:
                _log_error('mac_terminate_prompt_thread_failed',
                           'cannot start quit prompt thread',
                           exception=e)
            return False
        try:
            platform.set_terminate_callback(_mac_allow_terminate)
        except Exception as e:
            print(f'[MarkEase][mac] set terminate callback failed: {e}')

    # Windows: 文件对话框切回 UI 线程执行（否则跑到屏幕左上角）
    try:
        platform.install_ui_thread_dialogs(window)
    except Exception as e:
        print(f'[MarkEase] install_ui_thread_dialogs failed: {e}')

    _log_event('window_created', 'pywebview window created')

    # macOS 使用系统原生菜单栏；Windows / Linux 返回 None，继续用应用内 HTML 菜单
    native_menu = None
    try:
        native_menu = platform.get_native_menu(window, api)
    except Exception as e:
        print(f'[MarkEase] native menu failed: {e}')
        _log_error('native_menu_failed',
                   'platform.get_native_menu raised',
                   exception=e)

    _geometry_state = {'timer': None, 'w': win_w, 'h': win_h}

    def _save_window_geometry(width=None, height=None):
        try:
            w = int(width if width is not None else _geometry_state['w'])
            h = int(height if height is not None else _geometry_state['h'])
            if w < 800 or h < 600:
                return
            if (int(api._settings.get('window_width', 1200)) != w or
                    int(api._settings.get('window_height', 800)) != h):
                api._settings.set('window_width', w)
                api._settings.set('window_height', h)
        except Exception as e:
            print(f'[MarkEase] save window geometry failed: {e}')

    def _queue_window_geometry(width, height):
        _geometry_state['w'] = width
        _geometry_state['h'] = height
        if _geometry_state['timer'] is not None:
            try:
                _geometry_state['timer'].cancel()
            except Exception:
                pass
        timer = threading.Timer(
            0.45, lambda: _save_window_geometry(width, height))
        timer.daemon = True
        _geometry_state['timer'] = timer
        timer.start()

    def on_resized(width, height):
        _queue_window_geometry(width, height)

    def on_closing():
        # ★ 修复死锁：不能在 closing 回调里同步调用 evaluate_js。
        #   改用独立线程 + 小延迟异步通知前端弹窗。
        global _APP_SHUTTING_DOWN
        _save_window_geometry()
        try:
            if api._force_close:
                _APP_SHUTTING_DOWN = True
                _log_event('closing_force',
                           'closing event: force_close=True; allow')
                return True
            if api._is_dirty:
                _log_event('closing_dirty',
                           'closing event: dirty=True; asking frontend')

                def _notify_frontend():
                    # 等主线程从 closing 回调返回后再通知前端
                    time.sleep(0.1)
                    try:
                        window.evaluate_js(
                            'window.onCloseRequested && window.onCloseRequested()'
                        )
                    except Exception as e:
                        print(f'[MarkEase] onCloseRequested failed: {e}')
                        _log_error('on_close_requested_failed',
                                   'window.evaluate_js raised in '
                                   'notify thread',
                                   exception=e)

                t = threading.Thread(target=_notify_frontend, daemon=True)
                t.start()
                return False  # 取消本次关闭
            _APP_SHUTTING_DOWN = True
            _log_event('closing_clean',
                       'closing event: clean state; allow')
            # ★ 修复：在窗口真正销毁前就把会话标记为正常退出。
            #   macOS 上 ⌘W 可能直接结束进程，on_closed / main() 收尾
            #   不一定来得及执行；漏标记会被守护进程误判为崩溃。
            if platform.is_macos:
                try:
                    api.mark_clean_exit()
                except Exception as e:
                    _log_error('closing_mark_clean_failed',
                               'mark_clean_exit in on_closing failed',
                               exception=e)
        except Exception as e:
            _APP_SHUTTING_DOWN = True
            print(f'[MarkEase] on_closing error: {e}')
            _log_error('on_closing_error',
                       'Unexpected error inside on_closing',
                       exception=e)
        return True

    def on_closed():
        global _APP_SHUTTING_DOWN
        _APP_SHUTTING_DOWN = True
        # 主动关闭流程（保存 / 不保存）或本来就没有未保存内容时才清理草稿；
        # 其它异常关闭保留草稿，交给守护进程恢复。
        try:
            if api._force_close or not api._is_dirty:
                api.mark_clean_exit()
            else:
                api.flush_recovery_cache()
        except Exception as e:
            _log_error('mark_clean_exit_failed',
                       'mark_clean_exit raised', exception=e)
        try:
            platform.set_shutting_down(True)
        except Exception:
            pass
        _log_event('window_closed', 'Window closed event received')
        try:
            api.close_all_pickers()
        except Exception as e:
            _log_error('close_pickers_failed',
                       'api.close_all_pickers raised',
                       exception=e)
        try:
            api._asset_server.stop()
        except Exception as e:
            _log_error('asset_server_stop_failed',
                       'api._asset_server.stop raised',
                       exception=e)

    _pdf_test_out = None
    if '--pdf-test' in sys.argv:
        idx = sys.argv.index('--pdf-test')
        _pdf_test_out = (sys.argv[idx + 1] if len(sys.argv) > idx + 1
                         else os.path.abspath('markease_pdf_test.pdf'))

    _open_file_test = None
    if '--open-file-test' in sys.argv:
        idx = sys.argv.index('--open-file-test')
        if len(sys.argv) > idx + 1:
            _open_file_test = sys.argv[idx + 1]

    _test_started = {'done': False}

    def on_loaded():
        # Windows：WebView2 进程崩溃自恢复（macOS / Linux 无此机制）
        if platform.is_windows:
            try:
                _install_webview2_process_failed_recovery(window, api)
            except Exception as e:
                print(f'[MarkEase][webview2] recovery hook failed: {e}')
                _log_error('webview2_recovery_hook_failed',
                           'on_loaded recovery hook raised',
                           exception=e)
        # macOS：把 open-file Apple Event 转交前端
        try:
            platform.start_open_file_watcher(window, api)
        except Exception as e:
            _log_error('open_file_watcher_failed',
                       'start_open_file_watcher raised',
                       exception=e)

        # Windows / macOS：系统原生文件拖放路径（Linux 用 GTK 钩子）
        if not platform.is_linux:
            try:
                platform.install_native_drop(window, api)
            except Exception as e:
                print(f'[MarkEase] install_native_drop failed: {e}')
                _log_error('install_native_drop_failed',
                           'platform.install_native_drop raised',
                           exception=e)

        # CI 冒烟测试：页面 loaded 之后才能安全 evaluate_js
        # on_loaded 可能触发多次（reload / 重建），只跑一次
        if not _test_started['done']:
            _test_started['done'] = True
            if '--ui-test' in sys.argv:
                _start_ui_test(window)
            if _pdf_test_out:
                _start_pdf_test(window, api, _pdf_test_out)
            if '--close-test' in sys.argv:
                _start_close_test(window)
            if '--quit-test' in sys.argv:
                _start_quit_test(window)
            if '--find-test' in sys.argv:
                _start_find_test(window)
            if _open_file_test:
                _start_open_file_test(window, _open_file_test)

    window.events.loaded += on_loaded
    window.events.resized += on_resized
    window.events.closing += on_closing
    window.events.closed += on_closed

    # ★ 启动看门狗：窗口未响应超时 → 强制退出
    try:
        platform.start_hang_watchdog(window)
    except Exception as e:
        print('[MarkEase][watchdog] 启动失败: %s' % e)
        _log_error('watchdog_start_failed',
                   'Failed to start hang watchdog',
                   exception=e)

    icon_path = get_icon_path()
    if icon_path:
        print(f'[MarkEase] icon: {icon_path}')
    print(f'[MarkEase] url: {url}')

    _log_event('webview_start_called', 'Calling webview.start()',
               gui=platform.webview_gui(), debug=False,
               has_icon=bool(icon_path))

    try:
        webview.start(
            gui=platform.webview_gui(),
            debug=False,
            icon=icon_path if icon_path else None,
            # macOS 原生菜单（Windows / Linux 为 None，传 [] 不生效）
            menu=native_menu or [],
            # macOS 默认「编辑」菜单的中文本地化
            localization=platform.webview_localization(),
            # GUI 启动后的平台补充动作（macOS 调整菜单顺序）
            func=platform.on_webview_started,
            args=(window,),
            # ★ 显式指定本次启动的 WebView2 目录：避免 pywebview 使用临时目录
            #   或上一次崩溃残留的坏档案，导致 0x800700AA 空白窗口。
            storage_path=_USER_DATA_DIR,
        )
    except Exception as e:
        _log_critical('webview_start_failed',
                      'webview.start raised',
                      exception=e)
        raise
    finally:
        # 退出时删除本次专用目录（失败也无妨，下次启动会清理）
        if _USER_DATA_DIR:
            try:
                import shutil
                shutil.rmtree(_USER_DATA_DIR, ignore_errors=True)
            except Exception:
                pass

    _log_event('webview_start_returned',
               'webview.start returned; main() is exiting')

    # ★ 关窗后"假死"（macOS 上被系统判定 hang）：webview.start() 返回后
    #   Python 进入 _Py_Finalize → wait_for_thread_shutdown，会去 join 一个
    #   非 daemon 线程（pywebview / PyObjC 的 GUI 线程），它永远不会结束，
    #   主线程就一直卡在 __psynch_cvwait，20 秒后被系统判定无响应。
    #   这里先把非 daemon 线程记进日志（便于以后定位），然后直接 os._exit
    #   跳过解释器收尾 —— atexit / 资源清理已经在 on_closed 和 finally 里做完。
    try:
        leftover = [t.name for t in threading.enumerate()
                    if not t.daemon and t is not threading.current_thread()]
        _log_event('shutdown_threads', 'non-daemon threads at shutdown',
                   threads=leftover)
    except Exception:
        pass

    # 正常退出兜底：清理草稿；异常状态保留给守护进程
    try:
        if api._force_close or not api._is_dirty:
            api.mark_clean_exit()
        else:
            api.flush_recovery_cache()
    except Exception:
        pass

    _hard_exit(0)


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        sys.exit(0 if _run_self_test() else 1)
    if '--net-test' in sys.argv:
        sys.exit(0 if _run_net_test() else 1)
    if '--ime-test' in sys.argv:
        sys.exit(platform.run_ime_probe())
    try:
        main()
    except SystemExit:
        raise
    except BaseException as e:
        # 顶层兜底：任何未捕获异常都写 CRITICAL，然后硬退出，避免同样的
        # 解释器收尾 hang（异常路径下 pywebview 的线程同样不会结束）。
        try:
            _log_critical('main_unhandled_exception',
                          'Unhandled exception escaped main()',
                          exception=e)
        except Exception:
            pass
        try:
            import traceback
            traceback.print_exc()
        except Exception:
            pass
        _hard_exit(1)
