# -*- coding: utf-8 -*-
"""
MarkEase 平台抽象层：默认实现 / 接口约定。

设计目标
--------
- **业务代码只依赖本模块的接口**，不出现 ``sys.platform`` 分支；
- Windows 的既有行为原样保留在 ``win.py``，保证 v2.1.6 行为不变；
- macOS / Linux 的差异全部收敛在 ``mac.py`` / ``linux.py``；
- 新增功能时：通用逻辑写在 ``app/`` / ``converters/``，只有
  "操作系统不同做法"的少数函数才加到平台层。

所有方法都必须**永不抛出未捕获异常**（返回 {'ok': False, ...} 或安全默认值），
避免因为某个平台缺少可选依赖导致整个应用无法启动。
"""

import os
import shutil
import subprocess
import time


def record_native_drop_paths(api, event):
    """从 pywebview 的 DOM ``drop`` 事件里取出原生文件路径并缓存。

    pywebview 会在事件的 ``dataTransfer.files[*].pywebviewFullPath`` 中填入
    完整本地路径（Windows 来自 ``CoreWebView2File.Path``，macOS 来自
    ``NSPasteboard``）。返回去重后的路径列表；``api`` 为空时只解析不写缓存。
    """
    paths = []
    try:
        dt = (event or {}).get('dataTransfer') or {}
        files = dt.get('files') or []
        for item in files:
            try:
                raw = (item.get('pywebviewFullPath') or
                       item.get('path') or '')
            except Exception:
                raw = ''
            if not raw:
                continue
            try:
                path = os.path.normpath(str(raw))
            except Exception:
                path = str(raw)
            if path and path not in paths:
                paths.append(path)
    except Exception:
        return []

    if api is not None and paths:
        try:
            api._pending_drop_paths = paths
            api._pending_drop_ts = time.time()
        except Exception:
            pass
    return paths


class PlatformBase:
    """平台默认实现（Unix 风格），子类按需覆盖。"""

    name = 'unknown'
    is_windows = False
    is_macos = False
    is_linux = False

    def __init__(self):
        self._storage_path = None
        self._shutting_down = False

    # ------------------------------------------------------------
    #  启动 / WebView
    # ------------------------------------------------------------
    def prepare_webview_env(self):
        """在 ``import webview`` **之前**调用，配置平台专用环境变量。

        返回本次启动使用的 webview storage/profile 目录（可为 None）。
        Windows 用它设置 WEBVIEW2_*；macOS / Linux 无此需要。
        """
        return None

    def webview_gui(self):
        """pywebview 后端名：edgechromium / cocoa / gtk。None = 自动选择。"""
        return None

    def get_icon_path(self, base_dir):
        """返回窗口 / 安装包图标路径；找不到返回 None。"""
        return None

    def get_storage_path(self):
        return self._storage_path

    def init_app_integration(self):
        """创建窗口前的系统集成（如 macOS 的 open-file Apple Event 监听）。"""
        return None

    def start_open_file_watcher(self, window, api):
        """窗口就绪后监听"系统再次要求打开文件"（如 macOS Apple Event）。"""
        return None

    def install_native_drop(self, window, api=None):
        """安装系统原生文件拖放钩子（Windows WebView2 / macOS WKWebView）。

        浏览器安全模型不会把拖入文件的本地路径暴露给页面：``File.path``
        为空、``text/uri-list`` 只有文件名，所以页面只能显示文件名。
        pywebview 6 为 DOM 的 ``drop`` 事件实现了原生路径转发：

        - Windows(WebView2)：``postMessageWithAdditionalObjects`` 把
          ``CoreWebView2File`` 交给宿主，宿主取得 ``Path``；
        - macOS(WKWebView)：重写 ``performDragOperation:``，从
          ``NSPasteboard`` 读取 ``NSURL`` 文件路径。

        这里在页面已有的 drop 容器上注册一个 Python 侧监听器，把原生路径
        缓存到 ``api._pending_drop_paths``；页面在真正的 drop 事件里调用
        ``api.take_native_drop()`` 取走，这样"文件只是拖过窗口、没有松手"
        不会误打开。Linux 的 GTK 钩子保持不变（行为一致，见 linux.py）。

        低版本 pywebview 没有 DOM 拖放转发能力时安全跳过，页面仍按原有
        方式打开文件（路径为空时显示文件名）。
        """
        if getattr(self, '_native_drop_installed', False):
            return False
        self._native_drop_installed = True

        try:
            from webview.dom import DOMEventHandler
        except Exception as e:
            print(f'[MarkEase][{self.name}] native drop unavailable: {e}',
                  flush=True)
            return False

        def _on_drop(event):
            try:
                paths = record_native_drop_paths(api, event)
                if paths:
                    print(f'[MarkEase][{self.name}] native drop paths: '
                          f'{paths}', flush=True)
            except Exception as e:
                print(f'[MarkEase][{self.name}] native drop handler failed: '
                      f'{e}', flush=True)

        handler = DOMEventHandler(_on_drop)
        selectors = '#editor-container, #preview-container, #preview'
        installed = 0
        try:
            elements = window.dom.get_elements(selectors)
        except Exception as e:
            print(f'[MarkEase][{self.name}] native drop query failed: {e}',
                  flush=True)
            elements = []
        for idx, el in enumerate(elements):
            try:
                # ★ 不用 el.events.drop += handler：pywebview 6.2 的
                #   Element.__generate_events 只枚举 element 与"祖父"原型，
                #   <article id="preview"> 的 ondrop 在 HTMLElement.prototype
                #   上，会被漏掉（报 'EventContainer' has no attribute 'drop'）。
                #   直接 el.on('drop', ...) 不依赖该枚举，同时会正确增加
                #   _dnd_state['num_listeners']，原生路径转发照常生效。
                el.on('drop', handler)
                if len(el._event_handlers.get('drop', [])) > 0:
                    installed += 1
            except Exception as e:
                print(f'[MarkEase][{self.name}] native drop bind failed '
                      f'(idx={idx}): {e}', flush=True)

        if installed:
            print(f'[MarkEase][{self.name}] native file-drop hook installed '
                  f'({installed} containers)', flush=True)
            return True
        return False

    def install_webview_recovery(self, window, api):
        """安装 WebView 崩溃自恢复（仅 Windows WebView2 有实现）。"""
        return None

    def start_hang_watchdog(self, window):
        """窗口未响应看门狗（仅 Windows 有实现）。"""
        return None

    def get_native_menu(self, window, api):
        """返回 pywebview 原生菜单列表；None 表示沿用应用内 HTML 菜单。"""
        return None

    def webview_localization(self):
        """pywebview 内置菜单（如 macOS 编辑菜单）的本地化文案。"""
        return {}

    def set_zoom(self, window, factor):
        """设置 WebView 原生缩放；返回 False 表示平台不支持。"""
        return False

    def child_window_position(self, window, width, height):
        """子窗口（如插入图片）放在父窗口正中；None 表示交给系统。"""
        return None

    def install_ui_thread_dialogs(self, window):
        """平台默认：对话框直接用 pywebview 的实现。"""
        return None

    def on_webview_started(self, window=None):
        """GUI 启动后的平台补充动作（macOS 用于调整菜单顺序）。"""
        return None

    def run_ime_probe(self):
        """--ime-test：开一个纯 GTK 输入框用于排查输入法（仅 Linux 实现）。"""
        return 1

    def restart_app(self):
        """重启应用（macOS 切换语言刷新原生菜单用）。返回是否成功。"""
        return False

    def quit_immediately(self):
        """立即退出进程（绕过 Python 解释器 finalize / 线程 join）。"""
        return False

    def set_shutting_down(self, value):
        self._shutting_down = bool(value)

    def is_shutting_down(self):
        return bool(self._shutting_down)

    # ------------------------------------------------------------
    #  剪贴板
    # ------------------------------------------------------------
    def read_clipboard_text(self):
        """读取系统剪贴板纯文本；失败抛异常，由调用方转成 {'ok': False}。"""
        raise RuntimeError('当前平台暂不支持读取系统剪贴板')

    @staticmethod
    def _read_clipboard_from_commands(commands):
        """依次尝试若干外部命令，返回第一个成功命令的 stdout 文本。"""
        for cmd in commands:
            exe = shutil.which(cmd[0])
            if not exe:
                continue
            try:
                proc = subprocess.run(
                    [exe] + list(cmd[1:]),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    timeout=5,
                )
            except Exception:
                continue
            if proc.returncode != 0:
                continue
            try:
                return proc.stdout.decode('utf-8')
            except UnicodeDecodeError:
                return proc.stdout.decode('utf-8', errors='replace')
        raise RuntimeError('未找到可用的剪贴板读取工具（xclip / xsel / wl-paste / pbpaste）')

    # ------------------------------------------------------------
    #  文件管理器
    # ------------------------------------------------------------
    def open_directory(self, path, select_path=None):
        """在文件管理器中打开目录（可选选中其中的文件）。"""
        folder = path if os.path.isdir(path) else os.path.dirname(path)
        if select_path and os.path.exists(select_path):
            # 有明确要选中的文件时，优先走平台自己的“定位”实现
            try:
                result = self.reveal(select_path)
                if result.get('ok'):
                    return result
            except Exception:
                pass
        opener = 'open' if self.is_macos else 'xdg-open'
        subprocess.Popen([opener, folder])
        return {'ok': True}

    def reveal(self, path):
        """在文件管理器中显示并选中文件（默认退化为打开所在目录）。"""
        path = os.path.abspath(path)
        if not os.path.exists(path):
            return {'ok': False, 'error': '文件不存在：' + path}
        try:
            folder = path if os.path.isdir(path) else os.path.dirname(path)
            return self.open_directory(folder)
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ------------------------------------------------------------
    #  PDF 导出
    # ------------------------------------------------------------
    def supports_pdf_export(self):
        return False

    def export_pdf(self, window, pdf_path):
        """把当前预览导出为 PDF（打印媒体）。"""
        return {'ok': False, 'error': '当前平台暂不支持导出 PDF'}

    # ------------------------------------------------------------
    #  文件关联
    # ------------------------------------------------------------
    def setup_file_associations_on_first_run(self):
        """首次启动时注册"新建 Markdown 文件"等系统级入口（可选）。"""
        return {'ok': False, 'skipped': True, 'reason': 'not supported'}

    def register_shell_new(self):
        """注册"右键 → 新建 Markdown 文件"（Windows ShellNew / Linux .desktop）。"""
        return {'ok': False, 'skipped': True, 'reason': 'not supported'}

    def set_as_default_program(self):
        return {'ok': False, 'error': '当前平台不支持自动注册默认程序'}

    def is_default_program(self):
        return False

    def get_default_program_name(self):
        return 'Markdown File'

    # ------------------------------------------------------------
    #  命令行 / 启动文件
    # ------------------------------------------------------------
    def parse_startup_file(self, argv):
        """从命令行参数取第一个存在的文件路径。"""
        found = []
        for arg in (argv or [])[1:]:
            if not arg or arg.startswith('--') or arg.startswith('-psn'):
                continue
            try:
                p = os.path.abspath(arg)
            except Exception:
                continue
            if os.path.isfile(p):
                found.append(p)
        return found[0] if found else ''
