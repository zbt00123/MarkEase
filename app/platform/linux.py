# -*- coding: utf-8 -*-
"""
MarkEase Linux 平台实现（GTK / WebKit2GTK）。

- 窗口后端：pywebview 的 gtk（WebKit2 4.1，回退 4.0）
- 剪贴板：wl-paste / xclip / xsel
- 文件管理器：xdg-open
- PDF：WebKit2.PrintOperation（GTK 打印管线，导出 PDF，打印媒体分页）
- 文件关联：~/.local/share/applications/markease.desktop + xdg-mime

★ 本模块只在 Linux 上被 import；gi / Gtk 相关 import 一律放在函数内部，
  避免 Windows / macOS 因为缺少 GI 而启动失败。
"""

import os
import sys
import time
import glob
import json
import shutil
import subprocess
import tempfile
import threading

from urllib.parse import unquote

from .base import PlatformBase


DESKTOP_FILE_NAME = 'markease.desktop'


class LinuxPlatform(PlatformBase):
    name = 'Linux'
    is_linux = True

    # ---------- 启动 / 窗口 ----------
    def webview_gui(self):
        return 'gtk'

    def get_icon_path(self, base_dir):
        for name in ('icon-512.png', 'icon-256.png', 'icon.png',
                     'markease.png'):
            path = os.path.join(base_dir, 'resources', 'icons', name)
            if os.path.exists(path):
                return path
        # 打包版会把 png 放在数据目录根部附近，再兜底找一次
        for path in glob.glob(os.path.join(base_dir, 'resources', 'icons',
                                           '*.png')):
            return path
        return None

    def init_app_integration(self):
        """窗口创建前的 GTK 设置。

        GNOME 下 GTK 只要检测到 GApplication 的 app menu / menubar 就会切到
        CSD 模式，标题栏常常只画一个关闭按钮。这里关掉这两个选项，让窗口
        回到普通装饰（最小化 / 最大化 / 关闭 三键）。
        """
        try:
            import gi
            gi.require_version('Gtk', '3.0')
            from gi.repository import Gtk
            settings = Gtk.Settings.get_default()
            if settings is not None:
                for prop, value in (('gtk-shell-shows-app-menu', False),
                                    ('gtk-shell-shows-menubar', False)):
                    try:
                        settings.set_property(prop, value)
                    except Exception:
                        pass

                # ★ 输入法：GNOME 的 XSettings 把 gtk-im-module 设成了
                #   'wayland'，而本会话里 fcitx5 的 GTK3 模块没被启用，
                #   整个进程就只能收到英文按键。这里显式指向 fcitx5 / fcitx
                #   模块（仅在系统确实装了该模块、且用户在用 fcitx 时）。
                try:
                    hint = ((os.environ.get('XMODIFIERS') or '') + ' ' +
                            (os.environ.get('GTK_IM_MODULE') or '')).lower()
                    fcitx_user = ('fcitx' in hint or os.path.isdir(
                        os.path.expanduser('~/.config/fcitx5')))
                    if fcitx_user:
                        for mod_dir in glob.glob(
                                '/usr/lib/*/gtk-3.0/3.0.0/immodules'):
                            try:
                                names = os.listdir(mod_dir)
                            except OSError:
                                continue
                            module = None
                            if 'im-fcitx5.so' in names:
                                module = 'fcitx5'
                            elif 'im-fcitx.so' in names:
                                module = 'fcitx'
                            if module:
                                settings.set_property('gtk-im-module', module)
                                print('[MarkEase][linux] gtk-im-module=%s'
                                      % module, flush=True)
                                break
                except Exception as e:
                    print('[MarkEase][linux] ime setup failed: %s' % e,
                          flush=True)
        except Exception as e:
            print(f'[MarkEase][linux] GTK settings init failed: {e}')
        return None

    def prepare_webview_env(self):
        # WebKitGTK 在某些虚拟机 / 无 GPU 环境下 DMA-BUF 渲染会崩溃。
        # 只在用户没有显式设置时关闭，保证 CI 与远程桌面可启动。
        os.environ.setdefault('WEBKIT_DISABLE_DMABUF_RENDERER', '1')

        # ★ PyInstaller 会把 GTK_PATH 指向打包目录（_internal），GTK 因此只
        #   在这个目录下找 immodules；系统装的 im-fcitx5.so 找不到，整个进程
        #   就收不到输入法事件（纯 Gtk.Entry 也打不出中文）。
        #   把系统的 GTK 模块目录补到最前面。
        sys_gtk = '/usr/lib/x86_64-linux-gnu'
        current = os.environ.get('GTK_PATH', '')
        parts = [p for p in current.split(':') if p]
        if sys_gtk not in parts:
            os.environ['GTK_PATH'] = ':'.join([sys_gtk] + parts)

        # 同一原因：让 GTK 能找到系统的 immodules.cache
        cache = '/usr/lib/x86_64-linux-gnu/gtk-3.0/3.0.0/immodules.cache'
        if os.path.isfile(cache) and not os.environ.get('GTK_IM_MODULE_FILE'):
            os.environ['GTK_IM_MODULE_FILE'] = cache
        return None

    def set_zoom(self, window, factor):
        """WebKitGTK 原生缩放（1.0 = 100%）。"""
        try:
            wv = self._webkit_webview(window)
            if wv is None:
                return False
            wv.set_zoom_level(float(factor))
            return True
        except Exception as e:
            print(f'[MarkEase][linux] set_zoom failed: {e}', flush=True)
            return False

    def on_webview_started(self, window=None):
        """GUI 启动后修窗口装饰 + 记录输入法状态。"""
        w = self._resolve_gtk_window(window)
        print('[MarkEase][linux] window=%r native=%r'
              % (type(window).__name__ if window is not None else None,
                 type(w).__name__ if w is not None else None), flush=True)

        if w is not None:
            try:
                w.set_decorated(True)
                w.set_resizable(True)
                w.set_deletable(True)
            except Exception as e:
                print(f'[MarkEase][linux] restore decorations failed: {e}',
                      flush=True)

            # ★ GNOME 下 pywebview 的 Gtk.ApplicationWindow 会被打成 CSD，
            #   标题栏只画一个关闭按钮（同机其他 GTK 应用三个键都正常）。
            #   直接换成我们自己的 Gtk.HeaderBar：show_close_button=True 时
            #   GTK 会按 button-layout 画 最小化 / 最大化 / 关闭。
            try:
                from gi.repository import Gtk
                header = Gtk.HeaderBar()
                header.set_show_close_button(True)
                header.set_title(w.get_title() or 'MarkEase')
                w.set_titlebar(header)
                print('[MarkEase][linux] installed HeaderBar', flush=True)
            except Exception as e:
                print(f'[MarkEase][linux] headerbar failed: {e}', flush=True)

        try:
            from gi.repository import Gtk, Gdk
            settings = Gtk.Settings.get_default()
            im = settings.get_property('gtk-im-module') if settings else ''
            display = Gdk.Display.get_default()
            print('[MarkEase][linux][ime] gtk-im-module=%r GTK_IM_MODULE=%r '
                  'XMODIFIERS=%r display=%s'
                  % (im, os.environ.get('GTK_IM_MODULE'),
                     os.environ.get('XMODIFIERS'),
                     type(display).__name__ if display else 'none'),
                  flush=True)
        except Exception as e:
            print(f'[MarkEase][linux][ime] probe failed: {e}', flush=True)

    @staticmethod
    def _resolve_gtk_window(window):
        """拿到底层的 Gtk.ApplicationWindow（pywebview 不同版本挂的位置不同）。"""
        candidates = []
        try:
            candidates.append(getattr(window, 'native', None))
        except Exception:
            pass
        try:
            from webview.platforms import gtk as gtk_backend
            view = gtk_backend.BrowserView.instances.get(
                getattr(window, 'uid', None))
            if view is not None:
                candidates.append(getattr(view, 'window', None))
                candidates.append(view)
        except Exception:
            pass
        for cand in candidates:
            if cand is None:
                continue
            for obj in (cand, getattr(cand, 'window', None)):
                if obj is not None and hasattr(obj, 'set_titlebar'):
                    return obj
        return None

    def run_ime_probe(self):
        """--ime-test：在本进程里开一个纯 GTK 输入框。

        用来区分"输入法在整个进程里失效"还是"只有 WebKit 拿不到输入法"：
        这个窗口能打中文 → 问题在 WebKit；不能打 → 进程/环境层面。
        """
        try:
            import gi
            gi.require_version('Gtk', '3.0')
            from gi.repository import Gtk, Gdk
            settings = Gtk.Settings.get_default()
            print('[MarkEase][ime-test] gtk-im-module=%r display=%s'
                  % (settings.get_property('gtk-im-module') if settings else '',
                     type(Gdk.Display.get_default()).__name__),
                  flush=True)
            print('[MarkEase][ime-test] gi=%s Gtk=%d.%d.%d'
                  % (getattr(gi, '__version__', '?'),
                     Gtk.get_major_version(), Gtk.get_minor_version(),
                     Gtk.get_micro_version()), flush=True)
            for key in ('LD_LIBRARY_PATH', 'GI_TYPELIB_PATH',
                        'GSETTINGS_SCHEMA_DIR', 'XDG_DATA_DIRS',
                        'GTK_PATH', 'GTK_IM_MODULE', 'XMODIFIERS'):
                print('[MarkEase][ime-test] env %s=%r'
                      % (key, os.environ.get(key)), flush=True)
            for mod_dir in glob.glob('/usr/lib/*/gtk-3.0/3.0.0/immodules'):
                try:
                    print('[MarkEase][ime-test] immodules(%s)=%r'
                          % (mod_dir, sorted(os.listdir(mod_dir))), flush=True)
                except OSError as e:
                    print('[MarkEase][ime-test] immodules(%s) failed: %s'
                          % (mod_dir, e), flush=True)
            win = Gtk.Window(title='MarkEase IME probe')
            win.set_default_size(420, 120)
            entry = Gtk.Entry()
            entry.set_placeholder_text('在这里输入中文试试')
            win.add(entry)
            win.connect('destroy', Gtk.main_quit)
            win.show_all()
            Gtk.main()
            return 0
        except Exception as e:
            print(f'[MarkEase][ime-test] failed: {e}', flush=True)
            return 1

    def start_open_file_watcher(self, window, api):
        """页面加载完成后：补窗口标题栏按钮 + 安装原生拖放钩子。

        on_loaded 是在 pywebview 的工作线程里触发的，GTK 调用必须回到主线程，
        否则会死锁（CI 上的 --ui-test 超时就是这么来的）。
        """
        if getattr(self, '_hooks_scheduled', False):
            return None
        self._hooks_scheduled = True

        def _install():
            try:
                self._apply_window_chrome(window)
                self._install_native_drop(window, api)
            except Exception as e:
                print('[MarkEase][linux] install hooks failed: %s' % e,
                      flush=True)
            return False

        try:
            from gi.repository import GLib
            GLib.idle_add(_install)
        except Exception:
            _install()
        return None

    def _apply_window_chrome(self, window):
        if getattr(self, '_chrome_done', False):
            return
        w = self._resolve_gtk_window(window)
        print('[MarkEase][linux] chrome: window=%r'
              % (type(w).__name__ if w is not None else None), flush=True)
        if w is None:
            return
        try:
            from gi.repository import Gtk
            header = Gtk.HeaderBar()
            # 不用 GTK 自带的窗口按钮：GNOME 的 decoration-layout 在冻结进程里
            # 经常拿不到，结果标题栏一个按钮都不画。这里自己画三个按钮，
            # 不依赖任何外部设置。
            header.set_show_close_button(False)
            header.set_title(w.get_title() or 'MarkEase')

            theme = Gtk.IconTheme.get_default()

            def make_button(icon_name, fallback, tooltip, handler):
                if theme is not None and theme.has_icon(icon_name):
                    btn = Gtk.Button.new_from_icon_name(
                        icon_name, Gtk.IconSize.BUTTON)
                else:
                    btn = Gtk.Button.new_with_label(fallback)
                btn.set_relief(Gtk.ReliefStyle.NONE)
                btn.set_tooltip_text(tooltip)
                btn.connect('clicked', handler)
                btn.show_all()
                return btn

            def on_min(*_a):
                w.iconify()

            def on_max(*_a):
                if w.is_maximized():
                    w.unmaximize()
                else:
                    w.maximize()

            def on_close(*_a):
                w.close()

            # pack_end 多次调用时后加的靠左，最终顺序：最小化 / 最大化 / 关闭
            header.pack_end(make_button('window-close-symbolic', 'X',
                                        '关闭', on_close))
            header.pack_end(make_button('window-maximize-symbolic', '□',
                                        '最大化 / 还原', on_max))
            header.pack_end(make_button('window-minimize-symbolic', '—',
                                        '最小化', on_min))

            w.set_titlebar(header)
            header.show_all()
            w.set_resizable(True)
            w.set_decorated(True)
            self._chrome_done = True
            print('[MarkEase][linux] installed HeaderBar', flush=True)
        except Exception as e:
            print('[MarkEase][linux] headerbar failed: %s' % e, flush=True)

    def _install_native_drop(self, window, api=None):
        """把 GTK 的 drag-data-received 接到前端。

        WebKitGTK 某些版本的 HTML5 drop 事件既不填 dataTransfer.files，
        也不填 text/uri-list，页面里拿不到任何路径。这里只"收集"GTK 收到
        的 URI，真正触发导入由页面自己的 drop 事件决定 —— 否则文件拖过
        窗口（没松手）也会被导入。
        """
        if getattr(self, '_drop_hooked', False):
            return
        try:
            from webview.platforms import gtk as gtk_backend
            view = gtk_backend.BrowserView.instances.get(window.uid)
            wv = getattr(view, 'webview', None)
            if wv is None:
                print('[MarkEase][linux] drop hook: webview not found',
                      flush=True)
                return
            self._drop_hooked = True

            def _clear():
                if api is not None:
                    api._pending_drop_paths = []

            def _on_drag_data(_widget, _ctx, _x, _y, data, _info, _time):
                uris = []
                try:
                    uris = list(data.get_uris() or [])
                except Exception as e:
                    print('[MarkEase][linux] drop: get_uris failed: %s' % e,
                          flush=True)
                paths = []
                for uri in uris:
                    uri = str(uri)
                    if uri.lower().startswith('file://'):
                        path = unquote(uri[7:])
                        if os.path.exists(path):
                            paths.append(path)
                print('[MarkEase][linux] drop-capture: uris=%r paths=%r'
                      % (uris, paths), flush=True)
                if api is not None and paths:
                    api._pending_drop_paths = paths
                    api._pending_drop_ts = time.time()

            def _on_drag_leave(_widget, _ctx, _time):
                # 不要在这里清空：drag-leave 常常先于页面的 drop 事件触发，
                # 清掉会导致"松手时缓存为空"。缓存由时间戳自然过期。
                return False

            def _on_drag_drop(_widget, _ctx, _x, _y, _time):
                # 只记录"松手"这一步；真正的导入由页面的 drop 事件调
                # api.take_native_drop() 触发，避免两次导入。
                print('[MarkEase][linux] drop-commit: cached=%r'
                      % (getattr(api, '_pending_drop_paths', None),), flush=True)
                return False

            wv.connect('drag-data-received', _on_drag_data)
            wv.connect('drag-leave', _on_drag_leave)
            wv.connect('drag-drop', _on_drag_drop)
            print('[MarkEase][linux] native file-drop hook installed',
                  flush=True)
        except Exception as e:
            print('[MarkEase][linux] native drop hook failed: %s' % e,
                  flush=True)

    # ---------- 剪贴板 ----------
    def read_clipboard_text(self):
        return self._read_clipboard_from_commands([
            ('wl-paste', '--no-newline'),
            ('xclip', '-selection', 'clipboard', '-o'),
            ('xsel', '--clipboard', '--output'),
        ])

    # ---------- 文件管理器 ----------
    def open_directory(self, path, select_path=None):
        import subprocess
        folder = path if os.path.isdir(path) else os.path.dirname(path)
        if select_path and os.path.exists(select_path):
            result = self.reveal(select_path)
            if result.get('ok'):
                return result
        try:
            subprocess.Popen(['xdg-open', folder])
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def reveal(self, path):
        """在 Linux 文件管理器中打开目录并选中文件。

        xdg-open 只能打开目录、无法选中文件，这里按可靠性依次尝试：
        1. org.freedesktop.FileManager1.ShowItems（Nautilus / Dolphin /
           Nemo / Caja 等主流文件管理器都实现了该接口）；
        2. 各文件管理器自带的 ``--select`` 参数；
        3. 最后才退化为 xdg-open 打开所在目录。
        """
        import subprocess
        from urllib.parse import quote

        path = os.path.abspath(path or '')
        if not os.path.exists(path):
            return {'ok': False, 'error': '文件不存在：' + path}
        folder = path if os.path.isdir(path) else os.path.dirname(path)

        # 1) 标准 D-Bus 接口（URI 先 percent-encode，避免空格/逗号破坏参数）
        uri = 'file://' + quote(path.replace('\\', '/'), safe='/')
        dbus_send = shutil.which('dbus-send')
        if dbus_send:
            try:
                proc = subprocess.run(
                    [dbus_send, '--session', '--print-reply',
                     '--dest=org.freedesktop.FileManager1',
                     '--type=method_call',
                     '/org/freedesktop/FileManager1',
                     'org.freedesktop.FileManager1.ShowItems',
                     'array:string:' + uri, 'string:'],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=5,
                )
                if proc.returncode == 0:
                    return {'ok': True}
            except Exception:
                pass

        # 2) 常见文件管理器的 --select
        for prog, args in (
            ('nautilus', ['--select']),
            ('dolphin', ['--select']),
            ('nemo', ['--select']),
            ('caja', ['--select']),
        ):
            exe = shutil.which(prog)
            if not exe:
                continue
            try:
                cmd = [exe] + args + [path]
                subprocess.Popen(cmd, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL)
                return {'ok': True}
            except Exception:
                continue

        # 3) 兜底：打开所在目录
        try:
            subprocess.Popen(['xdg-open', folder])
            return {'ok': True, 'fallback': 'open_folder'}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- PDF ----------
    def supports_pdf_export(self):
        try:
            self._gtk_modules()
            return True
        except Exception:
            return False

    @staticmethod
    def _gtk_modules():
        """返回 (Gtk, GLib, webkit)，优先复用 pywebview 已加载的 WebKit2。"""
        from gi.repository import GLib, Gtk
        try:
            from webview.platforms import gtk as gtk_backend
            webkit = getattr(gtk_backend, 'webkit', None)
        except Exception:
            webkit = None
        if webkit is None:
            import gi
            for version in ('4.1', '4.0'):
                try:
                    gi.require_version('WebKit2', version)
                    break
                except Exception:
                    continue
            from gi.repository import WebKit2 as webkit
        return Gtk, GLib, webkit

    @staticmethod
    def _webkit_webview(window):
        gui = getattr(window, 'gui', None)
        wv = getattr(gui, 'webview', None)
        if wv is None:
            native = getattr(window, 'native', None)
            wv = getattr(native, 'webview', None)
        if wv is None:
            native = getattr(window, 'native', None)
            try:
                child = native.get_child() if native is not None else None
                while child is not None:
                    if hasattr(child, 'evaluate_javascript'):
                        wv = child
                        break
                    child = child.get_child() if hasattr(child, 'get_child') \
                        else None
            except Exception:
                pass
        return wv

    def _find_browser(self):
        try:
            from .browser_pdf import find_browser
            return find_browser()
        except Exception:
            return None

    def _export_pdf_chrome(self, window, pdf_path):
        try:
            from .browser_pdf import export_with_browser, app_root
            return export_with_browser(window, pdf_path, app_root())
        except Exception as e:
            print(f'[MarkEase][linux] browser PDF export failed: {e}')
            return False

    def export_pdf(self, window, pdf_path):
        # 首选本机 Chrome/Chromium 无头打印，失败再走 WebKit
        if self._export_pdf_chrome(window, pdf_path):
            # Chrome 会遵守 CSS @page（A4 + 2.54/3.17cm），不要再缩放重排，
            # 否则内容会整体缩小、每页底部空出一大块。
            return {'ok': True}

        try:
            Gtk, GLib, webkit = self._gtk_modules()
        except Exception as e:
            return {'ok': False,
                    'error': f'缺少 GTK / WebKit2 依赖，无法导出 PDF: {e}'}

        wv = self._webkit_webview(window)
        if wv is None:
            return {'ok': False, 'error': '无法获取 WebKit2 WebView'}

        parent = getattr(window, 'native', None)
        holder = {}
        done = threading.Event()

        def _do_export():
            try:
                op = webkit.PrintOperation.new(wv)
                try:
                    op.set_show_progress(False)
                except Exception:
                    pass

                # WebKit 兜底路径：Letter + 0.4in（与 CI 环境兼容），
                # 导出后再统一重排成 A4 + Word 边距。
                paper = Gtk.PaperSize.new_custom(
                    'na_letter', 'Letter', 612, 792, Gtk.Unit.POINTS)
                setup = Gtk.PageSetup()
                setup.set_paper_size(paper)
                setup.set_top_margin(0.4, Gtk.Unit.INCH)
                setup.set_bottom_margin(0.4, Gtk.Unit.INCH)
                setup.set_left_margin(0.4, Gtk.Unit.INCH)
                setup.set_right_margin(0.4, Gtk.Unit.INCH)
                try:
                    op.set_page_setup(setup)
                except Exception:
                    try:
                        op.set_default_page_setup(setup)
                    except Exception:
                        pass

                # WebKit2.PrintOperation 不是 Gtk.PrintOperation 子类，没有
                # set_export_file；用 GTK 的 “Print to File” 打印机导出 PDF。
                from urllib.parse import quote
                settings = Gtk.PrintSettings()
                try:
                    settings.set_printer('Print to File')
                except Exception:
                    pass
                # 纸张/边距由 PageSetup 提供
                settings.set('output-file-format', 'pdf')
                settings.set('output-uri', 'file://' + quote(pdf_path))
                op.set_print_settings(settings)

                def _on_finished(*_args):
                    done.set()

                def _on_failed(_op, error):
                    holder['error'] = error
                    done.set()

                try:
                    op.connect('finished', _on_finished)
                    op.connect('failed', _on_failed)
                except Exception:
                    pass

                op.print_()

                # 某些 GTK 版本不会发 finished 信号，轮询目标文件兜底
                def _watch_file():
                    for _ in range(600):
                        if done.is_set():
                            return
                        try:
                            if (os.path.exists(pdf_path) and
                                    os.path.getsize(pdf_path) > 100):
                                done.set()
                                return
                        except Exception:
                            pass
                        time.sleep(0.1)
                    done.set()

                threading.Thread(target=_watch_file, daemon=True,
                                 name='MarkEasePdfWatch').start()
            except Exception as e:
                holder['error'] = e
                done.set()
            return False

        try:
            GLib.idle_add(_do_export)
        except Exception as e:
            return {'ok': False, 'error': f'GTK 主线程调度失败: {e}'}

        if not done.wait(180):
            if self._export_pdf_chrome(window, pdf_path):
                self._normalize_pdf_layout(pdf_path)
                return {'ok': True}
            return {'ok': False, 'error': '导出 PDF 超时（180 秒）'}

        if holder.get('error') is not None and not os.path.exists(pdf_path):
            return {'ok': False, 'error': str(holder['error'])}
        if not os.path.exists(pdf_path):
            return {'ok': False, 'error': '未生成 PDF 文件'}
        try:
            with open(pdf_path, 'rb') as f:
                if f.read(5) != b'%PDF-':
                    return {'ok': False, 'error': 'WebKit2 未输出有效 PDF'}
        except Exception as e:
            return {'ok': False, 'error': str(e)}
        self._normalize_pdf_layout(pdf_path)
        return {'ok': True}

    def _slice_long_pdf(self, pdf_path):
        """把长卷 PDF 按 A4 + Word 默认边距切片。"""
        try:
            import pymupdf
        except Exception as e:
            print(f'[MarkEase][linux] pymupdf unavailable: {e}')
            return
        page_w, page_h = 595.28, 841.89
        margin_x, margin_y = 89.86, 72.0
        content_w = page_w - margin_x * 2
        content_h = page_h - margin_y * 2
        try:
            doc = pymupdf.open(pdf_path)
        except Exception as e:
            print(f'[MarkEase][linux] slice open failed: {e}')
            return
        try:
            if doc.page_count == 0:
                return
            first = doc[0].rect
            if abs(first.width - content_w) > 3:
                # 打印引擎没按长卷纸出图，保持原样（交给 Chrome/兜底）
                return
            out = pymupdf.open()
            tmp = pdf_path + '.tmp'
            for src in doc:
                h = src.rect.height
                y = 0.0
                while y < h - 1:
                    clip = pymupdf.Rect(0, y, content_w, min(y + content_h, h))
                    page = out.new_page(width=page_w, height=page_h)
                    page.show_pdf_page(
                        pymupdf.Rect(margin_x, margin_y,
                                     margin_x + content_w,
                                     margin_y + clip.height),
                        doc, src.number, clip=clip)
                    y += content_h
            out.save(tmp, garbage=3, deflate=True)
            out.close()
            doc.close()
            os.replace(tmp, pdf_path)
            print('[MarkEase][linux] pdf sliced to A4 + Word margins')
        except Exception as e:
            print(f'[MarkEase][linux] slice failed: {e}')

    @staticmethod
    def _pdf_content_bbox(page):
        """估算一页里实际内容的包围盒（忽略铺满整页的背景）。"""
        try:
            import pymupdf
        except Exception:
            return None
        rects = []
        try:
            for b in page.get_text('blocks'):
                rects.append(pymupdf.Rect(b[0], b[1], b[2], b[3]))
        except Exception:
            pass
        try:
            for info in page.get_image_info():
                bbox = info.get('bbox')
                if bbox:
                    rects.append(pymupdf.Rect(bbox))
        except Exception:
            pass
        try:
            page_area = abs(page.rect.width * page.rect.height) or 1.0
            for d in page.get_drawings():
                r = d.get('rect')
                if r is None:
                    continue
                # 铺满整页的底色/边框不算内容
                if abs(r.width * r.height) > page_area * 0.9:
                    continue
                rects.append(pymupdf.Rect(r))
        except Exception:
            pass
        if not rects:
            return None
        box = rects[0]
        for r in rects[1:]:
            box |= r
        if box.width <= 1 or box.height <= 1:
            return None
        return box

    def _normalize_pdf_layout(self, pdf_path):
        """把导出结果统一成 A4 + Word 默认页边距。

        不同打印引擎对 CSS @page 的遵守程度不一样（Chromium 与 WebKit2
        就有差别），这里按每页实际内容包围盒重新排到 A4 上，保证三平台
        导出的页边距一致。
        """
        try:
            import pymupdf
        except Exception as e:
            print(f'[MarkEase][linux] pymupdf unavailable: {e}')
            return
        page_w, page_h = 595.28, 841.89
        margin_x, margin_y = 89.86, 72.0
        try:
            doc = pymupdf.open(pdf_path)
            if doc.page_count == 0:
                doc.close()
                return
        except Exception as e:
            print(f'[MarkEase][linux] normalize open failed: {e}')
            return
        out = None
        tmp = pdf_path + '.tmp'
        try:
            out = pymupdf.open()
            for src in doc:
                clip = self._pdf_content_bbox(src)
                if clip is None:
                    continue
                cw = page_w - margin_x * 2
                ch = page_h - margin_y * 2
                scale = min(cw / clip.width, ch / clip.height)
                w = clip.width * scale
                h = clip.height * scale
                # 左对齐 + 顶部对齐（居中会让每页左边距随内容宽度变化）
                x = margin_x
                y = margin_y
                new = out.new_page(width=page_w, height=page_h)
                new.show_pdf_page(
                    pymupdf.Rect(x, y, x + w, y + h), doc, src.number,
                    clip=clip)
            if out.page_count == 0:
                return
            out.save(tmp, garbage=3, deflate=True)
            out.close()
            out = None
            os.replace(tmp, pdf_path)
            print('[MarkEase][linux] pdf normalized to A4 + Word margins')
        except Exception as e:
            print(f'[MarkEase][linux] normalize failed: {e}')
        finally:
            try:
                if out is not None:
                    out.close()
            except Exception:
                pass
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except Exception:
                pass
            try:
                doc.close()
            except Exception:
                pass

    # ---------- 文件关联（.desktop + xdg-mime） ----------
    def _applications_dir(self):
        data_home = os.environ.get('XDG_DATA_HOME') or \
            os.path.join(os.path.expanduser('~'), '.local', 'share')
        return os.path.join(data_home, 'applications')

    def _icon_install_path(self):
        data_home = os.environ.get('XDG_DATA_HOME') or \
            os.path.join(os.path.expanduser('~'), '.local', 'share')
        return os.path.join(data_home, 'icons', 'hicolor', '256x256',
                            'apps', 'markease.png')

    def _exec_command(self):
        if getattr(sys, 'frozen', False):
            return sys.executable
        main_py = os.path.join(
            os.path.dirname(os.path.dirname(os.path.dirname(
                os.path.abspath(__file__)))), 'main.py')
        return f'{sys.executable} "{main_py}"'

    def ensure_desktop_entry(self):
        """写入用户级 .desktop 与图标（不修改默认程序）。"""
        try:
            apps_dir = self._applications_dir()
            os.makedirs(apps_dir, exist_ok=True)

            icon_path = self.get_icon_path(
                os.path.dirname(os.path.dirname(os.path.dirname(
                    os.path.abspath(__file__)))))
            icon_installed = ''
            if icon_path and os.path.isfile(icon_path):
                target = self._icon_install_path()
                os.makedirs(os.path.dirname(target), exist_ok=True)
                try:
                    shutil.copyfile(icon_path, target)
                    icon_installed = target
                except Exception:
                    icon_installed = ''

            icon_value = icon_installed or 'markease'
            content = (
                '[Desktop Entry]\n'
                'Type=Application\n'
                'Name=MarkEase\n'
                'GenericName=Markdown Editor\n'
                'Comment=Markdown editor with WYSIWYG preview\n'
                f'Exec={self._exec_command()} %f\n'
                f'Icon={icon_value}\n'
                'Terminal=false\n'
                'Categories=Office;TextEditor;\n'
                'MimeType=text/markdown;text/x-markdown;\n'
                'Keywords=markdown;editor;notes;\n'
                'StartupWMClass=MarkEase\n'
            )
            path = os.path.join(apps_dir, DESKTOP_FILE_NAME)
            with open(path, 'w', encoding='utf-8') as f:
                f.write(content)
            try:
                os.chmod(path, 0o644)
            except Exception:
                pass

            # 刷新桌面数据库（命令不存在就跳过）
            for cmd in (['update-desktop-database', apps_dir],
                        ['gtk-update-icon-cache', '-f', '-t',
                         os.path.join(os.path.dirname(os.path.dirname(
                             os.path.dirname(self._icon_install_path()))))]):
                if shutil.which(cmd[0]):
                    try:
                        import subprocess
                        subprocess.run(cmd, stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL, timeout=10)
                    except Exception:
                        pass

            return {'ok': True, 'path': path, 'icon': icon_installed}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def setup_file_associations_on_first_run(self):
        # 只在打包版自动写桌面条目；源码运行时跳过，避免污染开发机
        if not getattr(sys, 'frozen', False):
            return {'ok': False, 'skipped': True, 'reason': 'not frozen'}
        return self.ensure_desktop_entry()

    def register_shell_new(self):
        result = self.ensure_desktop_entry()
        if result.get('ok'):
            result['name'] = 'MarkEase'
        return result

    def set_as_default_program(self):
        result = self.ensure_desktop_entry()
        if not result.get('ok'):
            return result
        xdg_mime = shutil.which('xdg-mime')
        if not xdg_mime:
            return {'ok': False, 'error': '未找到 xdg-mime（请安装 xdg-utils）'}
        try:
            import subprocess
            for mime in ('text/markdown', 'text/x-markdown'):
                subprocess.run([xdg_mime, 'default', DESKTOP_FILE_NAME, mime],
                               check=True, timeout=15)
            return {'ok': True, 'progid': DESKTOP_FILE_NAME,
                    'exe': sys.executable}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def is_default_program(self):
        xdg_mime = shutil.which('xdg-mime')
        if not xdg_mime:
            return False
        try:
            import subprocess
            out = subprocess.run(
                [xdg_mime, 'query', 'default', 'text/markdown'],
                stdout=subprocess.PIPE, timeout=10)
            return out.stdout.decode('utf-8', 'replace').strip() == \
                DESKTOP_FILE_NAME
        except Exception:
            return False

    def get_default_program_name(self):
        return 'Markdown 文件'
