# -*- coding: utf-8 -*-
"""
阶段 15 修订 9：
- 版本号唯一来源：version_info.txt（APP_INFO['version'] 动态读取）
- 兼容 pywebview 4.x / 5.x 的 FileDialog 常量
- 关于窗口：窗口标题本地化、on_top 置顶、notify_about_refresh 热刷新
- set_startup_file / get_startup_file（支持双击 .md 启动）

阶段 16：
- export_html / import_html_dialog / import_dropped_pdf / import_dropped_html
- 阶段 16 第 6 批：import_dropped_pdf_bytes（无 path 时的字节流导入）
- 阶段 16 第 7 批：_import_pdf_by_path 返回 doc_dir；import_dropped_pdf_bytes 走 data URL
- 阶段 16 第 8 批：_export_pdf_to_path 嵌入前绝对化图片路径
- 本轮：PDF 网络图片预加载 / proxy 代理

★ 本轮修订（图片自动迁移到 assets/）：
    1. _import_pdf_by_path：PDF 内图片落盘到 <pdf_dir>/assets/，
       MD 里用相对路径 assets/image_NNN.png；
       doc_dir 设为 <pdf_dir>
    2. save_file / save_file_as：保存前扫描 content 中所有本地图片
       （Temp 路径 / data URL），迁移到 <doc_dir>/assets/ 并改写为
       相对路径。返回新的 content 给前端刷新。
    3. 新增 finalize_imported_html(doc_dir, markdown_content)：
       第三方 HTML 转换后调用，把 data URL 图片落盘到
       <doc_dir>/assets/，返回改写后的 Markdown。

★ v2.1.2 新增（日志系统）：
    - get_log_dir()        返回日志目录路径
    - open_logs_dir()      在文件管理器中打开日志目录
    - log_frontend_error() 接收前端上报的 JS 错误

★ v2.1.3 新增（剪贴板）：
    - read_clipboard_text() 后端读取系统剪贴板纯文本
      （修复编辑窗口 / 预览编辑态右键菜单「粘贴」失效）

★ v2.1.9 新增（软件帮助）：
    - get_help_doc(lang)         读取 docs/help/<lang>.md
    - open_help_window()         打开独立帮助窗口（左侧目录 / 右侧内容）
    - notify_help_refresh()      主题 / 语言切换时热刷新帮助窗口
"""

import os
import sys
import json
import re
import base64
import hashlib
import shutil
import subprocess
import tempfile
import time
import functools
import webview
from converters.html_exporter import (
    export_html as _export_html_impl,
    absolutize_image_paths_in_markdown as _absolutize_md,
)
from converters.html_importer import import_html_file as _import_html_impl

# ★ v2.1.2：日志系统（软导入，不阻塞）
try:
    from app import logging_setup as _logging
except Exception:
    _logging = None

# ★ 平台层：剪贴板 / PDF / 文件关联 / 文件管理器全部走这里
from app.platform import platform
from app import net_utils
from app.crash_recovery import (
    CrashRecoveryCache,
    cleanup_stale_sessions,
    find_pending_sessions,
    start_guardian,
)


def _log_event(event, message=None, **context):
    if _logging is None:
        return
    try:
        _logging.record_event(event, message=message, **context)
    except Exception:
        pass


def _log_info(event, message=None, **context):
    if _logging is None:
        return
    try:
        _logging.log_info(event, message=message, **context)
    except Exception:
        pass


def _log_error(event, message=None, exception=None, **context):
    if _logging is None:
        return
    try:
        _logging.log_error(event, message=message,
                           exception=exception, **context)
    except Exception:
        pass


def _log_critical(event, message=None, exception=None, **context):
    if _logging is None:
        return
    try:
        _logging.log_critical(event, message=message,
                              exception=exception, **context)
    except Exception:
        pass


try:
    _OPEN_DIALOG = webview.FileDialog.OPEN
    _SAVE_DIALOG = webview.FileDialog.SAVE
except AttributeError:
    _OPEN_DIALOG = webview.OPEN_DIALOG
    _SAVE_DIALOG = webview.SAVE_DIALOG

# ★ pythonnet 不在模块导入时初始化。
#   CoreWebView2 PDF 导出时才由 app/platform/win.py 按需 `import clr`；
#   这样 macOS / Linux 完全不接触 .NET，Windows 启动也更快、更抗环境问题
#   （受限环境里 import clr 可能直接让进程崩溃）。


SETTINGS_FILE = os.path.join(os.path.expanduser('~'), '.markease', 'settings.json')
EMBED_NAME = 'markease_source.md'
MAX_IMAGE_SIZE = 20 * 1024 * 1024
MAX_DROP_PDF_SIZE = 100 * 1024 * 1024
IMAGE_EXTS = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'}

GITHUB_REPO = 'zbt00123/MarkEase'
GITHUB_RELEASES_API = f'https://api.github.com/repos/{GITHUB_REPO}/releases/latest'
GITHUB_RELEASES_PAGE = f'https://github.com/{GITHUB_REPO}/releases'

# ★ v2.2.0：后端返回给前端的用户可见文字（错误 / 警告）按界面语言本地化。
#   这里把历史中文文案映射到翻译键；未命中的动态文本保持原样。
_UI_ERROR_KEYS = {
    '窗口未就绪': 'err_window_not_ready',
    '标题为空': 'err_title_empty',
    '主 Api 未就绪': 'err_main_api_not_ready',
    '未找到图标文件': 'err_icon_not_found',
    'asset server 未就绪': 'err_asset_server_not_ready',
    'URL 为空': 'err_url_empty',
    '空 URL': 'err_empty_url',
    '未找到翻译文件': 'err_translation_not_found',
    '未找到帮助文档': 'err_help_doc_not_found',
    '当前平台不支持自动重启': 'err_restart_unsupported',
    '路径为空': 'err_path_empty',
    '空路径': 'err_empty_path',
    '文件不存在': 'err_file_not_found',
    '缺少 web/image_picker.html': 'err_picker_html_missing',
    '不是 Markdown 文件': 'err_not_markdown',
    '不是支持的图片格式': 'err_unsupported_image_format',
    '空数据': 'err_empty_data',
    '未知操作': 'err_unknown_operation',
    '文档未保存': 'err_document_unsaved',
    '当前系统缺少 PDF 导出组件': 'err_pdf_export_unavailable',
    'PDF 无可提取文本': 'err_pdf_no_text',
    '导出 PDF 失败': 'err_pdf_export_failed',
    '未生成 PDF 文件': 'err_pdf_not_generated',
    '无内容可导出': 'err_no_content_export',
    'PDF 解析失败': 'err_pdf_parse_failed',
    '解码后数据为空': 'err_decoded_data_empty',
    '文件不是有效的 PDF': 'err_invalid_pdf',
    'HTML 解析失败': 'err_html_parse_failed',
    '页面中未找到标题': 'err_title_not_found',
    'URL 格式无效': 'err_invalid_url',
    '无法解码 HTML 文件': 'err_html_decode_failed',
    '当前系统不支持注册表操作': 'err_registry_unsupported',
    '未知错误': 'unknown_error',
    '目录不存在': 'err_dir_not_exist',
    '仅支持 http/https 链接': 'err_http_only',
    'URL 缺少主机名': 'err_url_no_host',
    '未安装 PyMuPDF，请先运行: pip install PyMuPDF': 'err_pymupdf_missing',
    'PyMuPDF 未安装，无法导入 PDF': 'err_pymupdf_missing',
    'PDF 导入失败': 'err_pdf_import_failed',
    'HTML 导入失败': 'err_html_import_failed',
}

_UI_ERROR_PREFIXES = (
    ('文件不存在：', 'err_file_not_found_prefix'),
    ('PDF 解析失败: ', 'err_pdf_parse_failed_prefix'),
    ('数据转换失败: ', 'err_data_convert_failed_prefix'),
    ('base64 解码失败: ', 'err_base64_decode_failed_prefix'),
)

_UI_ERROR_PATTERNS = (
    (re.compile(r'^图片超过 (\d+)MB$'), 'err_image_too_large'),
    (re.compile(r'^PDF 超过 (\d+)MB$'), 'err_pdf_too_large'),
)

_UI_ASSOC_WARNING_RE = re.compile(
    r'^(\S+) 已被用户在「设置 → 默认应用」里指定过，'
    r'请手动改选 MarkEase 才能生效$')

UPDATE_CHECK_INTERVAL = 30 * 24 * 60 * 60

CURRENT_SHELL_NEW_VERSION = 2
RECENT_FILES_LIMIT = 10

DEFAULT_SETTINGS = {
    'theme': 'system',
    'language': 'system',
    'window_width': 1200,
    'window_height': 800,
    'sync_scroll': True,
    'zoom_percent': 100,
    'last_update_check': 0,
    'shell_new_registered': 0,
    'recent_files': [],
}


# ============================================================
#  图片迁移：正则和常量
# ============================================================

# Markdown 图片语法：![alt](url) 或 ![alt](<url>) 或 ![alt](url "title")
_MD_IMG_RE = re.compile(
    r'(!\[[^\]]*\]\()(\s*)(<[^>]*>|[^)\s]+)([^)]*)(\))'
)

# HTML <img src="...">
_HTML_IMG_RE = re.compile(
    r'(<img\b[^>]*?\bsrc\s*=\s*)(["\'])([^"\']*)(\2[^>]*>)',
    re.IGNORECASE
)

# data:image/xxx;base64,...
_DATA_URL_RE = re.compile(
    r'^data:image/([a-zA-Z0-9.+-]+);base64,(.+)$',
    re.DOTALL
)

_DATA_URL_EXT = {
    'png': '.png',
    'jpeg': '.jpg',
    'jpg': '.jpg',
    'gif': '.gif',
    'webp': '.webp',
    'bmp': '.bmp',
    'svg+xml': '.svg',
    'x-icon': '.ico',
    'vnd.microsoft.icon': '.ico',
}


def _read_version_from_file():
    try:
        base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        vi_path = os.path.join(base, 'version_info.txt')
        if not os.path.exists(vi_path) and getattr(sys, 'frozen', False):
            vi_path = os.path.join(sys._MEIPASS, 'version_info.txt')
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


_APP_VERSION = _read_version_from_file()


APP_INFO = {
    'name': 'MarkEase',
    'version': _APP_VERSION,
    'author': 'ZBT Studio',
    'author_url': 'https://github.com/zbt00123/',
    'outline_by': 'ChatGPT',
    'outline_url': 'https://chatgpt.com/',
    'coded_by': 'DeepSeek',
    'coded_url': 'https://chat.deepseek.com/',
    'license': 'MIT License',
}


# ============================================================
#  ★ v2.1.3 / 跨平台：读取系统剪贴板文本
#
#  WebView2 下 document.execCommand('paste') 会被 Chromium 直接拒绝，
#  navigator.clipboard.readText() 又依赖 clipboard-read 权限，均不可靠。
#  因此「右键菜单 → 粘贴」「编辑菜单 → 粘贴」改由 Python 后端读取剪贴板，
#  再由前端插入到保存好的光标 / 选区位置。
#
#  平台差异（Win32 / pbpaste / xclip 等）全部收敛在
#  app/platform/{win,mac,linux}.py::read_clipboard_text()。
# ============================================================

class Settings:
    def __init__(self):
        os.makedirs(os.path.dirname(SETTINGS_FILE), exist_ok=True)
        self._data = dict(DEFAULT_SETTINGS)
        self._load()

    def _load(self):
        if os.path.exists(SETTINGS_FILE):
            try:
                with open(SETTINGS_FILE, 'r', encoding='utf-8') as f:
                    self._data.update(json.load(f))
            except Exception:
                pass

    def save(self):
        try:
            with open(SETTINGS_FILE, 'w', encoding='utf-8') as f:
                json.dump(self._data, f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    def get(self, key, default=None):
        return self._data.get(key, default)

    def set(self, key, value):
        self._data[key] = value
        self.save()

    def get_all(self):
        return dict(self._data)


def _get_fitz():
    try:
        import pymupdf as fitz
        return fitz
    except ImportError:
        try:
            import fitz
            return fitz
        except ImportError:
            return None


def embed_markdown_into_pdf(pdf_path: str, markdown_text: str) -> bool:
    fitz = _get_fitz()
    if fitz is None:
        return False

    try:
        md_bytes = markdown_text.encode('utf-8')
        doc = fitz.open(pdf_path)
        tmp_path = None
        try:
            try:
                names = doc.embfile_names()
                if EMBED_NAME in names:
                    doc.embfile_del(EMBED_NAME)
            except Exception:
                pass

            doc.embfile_add(
                EMBED_NAME,
                md_bytes,
                filename=EMBED_NAME,
                ufilename=EMBED_NAME,
                desc='MarkEase original markdown',
            )

            fd, tmp_path = tempfile.mkstemp(suffix='.pdf')
            os.close(fd)
            doc.save(tmp_path, garbage=3, deflate=True)
        finally:
            doc.close()

        if tmp_path and os.path.exists(tmp_path):
            os.replace(tmp_path, pdf_path)
        return True
    except Exception:
        import traceback
        traceback.print_exc()
        return False


def _is_in_temp_dir(path):
    try:
        tmp_dir = os.path.normcase(os.path.abspath(tempfile.gettempdir()))
        p = os.path.normcase(os.path.abspath(path))
        return p.startswith(tmp_dir + os.sep)
    except Exception:
        return False


def _sanitize_image_name(name):
    name = (name or 'image').replace(' ', '_')
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name).strip().strip('.') or 'image'
    base, ext = os.path.splitext(name)
    if ext.lower() not in IMAGE_EXTS:
        ext = '.png'
    return base, ext.lower()


def _temp_image_path(base, ext):
    """未保存文档用的临时图片路径。

    ★ 目录随机、文件名保留原样。不能用 mkstemp —— 它生成的是
      ``tmpab12cd.jpg``，这个随机名会写进 Markdown，保存时再被
      ``_migrate_images_to_doc_dir`` 按文件名迁移到 ``assets/``，
      最终落到磁盘的就是随机名（macOS 拖拽必现，因为 WKWebView
      拿不到 file.path，只能走字节流）。
    """
    folder = tempfile.mkdtemp(prefix='markease_img_')
    name = (base or 'image') + (ext or '.png')
    return os.path.join(folder, name)


def _normalize_lang_code(lang: str) -> str:
    if not lang:
        return 'zh_CN'
    s = str(lang).strip().replace('-', '_')
    low = s.lower()

    mapping = {
        'zh_cn': 'zh_CN', 'zh_hans': 'zh_CN', 'zh_sg': 'zh_CN',
        'zh_tw': 'zh_TW', 'zh_hk': 'zh_TW', 'zh_hant': 'zh_TW',
        'en': 'en_US', 'en_us': 'en_US', 'en_gb': 'en_US',
        'ja': 'ja_JP', 'ja_jp': 'ja_JP',
        'ko': 'ko_KR', 'ko_kr': 'ko_KR',
    }
    if low in mapping:
        return mapping[low]
    if low.startswith('zh'):
        return 'zh_CN'
    if low.startswith('en'):
        return 'en_US'
    if low.startswith('ja'):
        return 'ja_JP'
    if low.startswith('ko'):
        return 'ko_KR'
    return 'zh_CN'


def _parse_version(v: str):
    if not v:
        return (0, 0, 0)
    s = str(v).strip().lstrip('vV')
    parts = re.split(r'[.\-+]', s)
    nums = []
    for p in parts:
        if p.isdigit():
            nums.append(int(p))
        else:
            break
    while len(nums) < 3:
        nums.append(0)
    return tuple(nums[:3])


# ============================================================
#  AboutApi
# ============================================================
class AboutApi:
    def __init__(self, web_dir, main_api=None):
        self._window = None
        self._web_dir = web_dir
        self._main_api = main_api

    def set_window(self, window):
        self._window = window

    def _t(self, key, fallback):
        try:
            if self._main_api is not None:
                return self._main_api._get_translation(key, fallback)
        except Exception:
            pass
        return fallback

    def fit_about_window(self, width, height):
        main = self._main_api
        if main is not None and hasattr(main, 'fit_about_window'):
            return main.fit_about_window(width, height)
        return {'ok': False, 'error': 'main api missing'}

    def close_window(self):
        if self._window is not None:
            try:
                self._window.destroy()
            except Exception:
                pass
        return {'ok': True}

    def set_window_title(self, title):
        if self._window is None:
            return {'ok': False, 'error': self._t('err_window_not_ready', '窗口未就绪')}
        try:
            t = str(title or '')
            if not t:
                return {'ok': False, 'error': self._t('err_title_empty', '标题为空')}
            try:
                self._window.title = t
            except Exception:
                if hasattr(self._window, 'set_title'):
                    self._window.set_title(t)
                else:
                    raise
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def get_settings(self):
        if self._main_api is not None and hasattr(self._main_api, '_settings'):
            return self._main_api._settings.get_all()
        return {'theme': 'system', 'language': 'system'}

    def get_translations(self, lang=None):
        if self._main_api is not None and hasattr(self._main_api, 'get_translations'):
            return self._main_api.get_translations(lang)
        return {'ok': False, 'error': self._t('err_main_api_not_ready', '主 Api 未就绪'),
                'lang': 'zh_CN', 'dict': {}}

    def get_version(self):
        info = dict(APP_INFO)
        info['ok'] = True
        info['version'] = _read_version_from_file()
        return info

    def open_external_url(self, url):
        """帮助窗口右键“在浏览器中搜索”使用。"""
        if self._main_api is not None and hasattr(self._main_api, 'open_external_url'):
            return self._main_api.open_external_url(url)
        return {'ok': False, 'error': 'main api missing'}

    def open_search(self, text):
        if self._main_api is not None and hasattr(self._main_api, 'open_search'):
            return self._main_api.open_search(text)
        return {'ok': False, 'error': 'main api missing'}

    def get_help_doc(self, lang=None):
        """帮助窗口：读取对应语言的 docs/help/<lang>.md。"""
        if self._main_api is not None and hasattr(self._main_api, 'get_help_doc'):
            return self._main_api.get_help_doc(lang)
        return {'ok': False, 'error': self._t('err_main_api_not_ready', '主 Api 未就绪'),
                'lang': 'zh_CN', 'markdown': '', 'base_url': ''}

    def _find_icon_path(self):
        candidates = []
        if getattr(sys, 'frozen', False):
            candidates.append(sys._MEIPASS)
        candidates.append(os.path.dirname(
            os.path.dirname(os.path.abspath(__file__))))

        names = ('图标.ico', 'icon.ico', 'MarkEase.ico')
        for base in candidates:
            for name in names:
                p = os.path.join(base, 'resources', 'icons', name)
                if os.path.exists(p):
                    return p
        return None

    def get_icon_url(self):
        from urllib.parse import quote

        icon_path = self._find_icon_path()
        if not icon_path:
            return {'ok': False, 'error': self._t('err_icon_not_found', '未找到图标文件')}

        if self._main_api is None or not hasattr(self._main_api, '_asset_port'):
            return {'ok': False, 'error': self._t(
                'err_asset_server_not_ready', 'asset server 未就绪')}

        port = self._main_api._asset_port
        abs_norm = os.path.abspath(icon_path).replace('\\', '/')
        url = f'http://127.0.0.1:{port}/fs/{quote(abs_norm, safe="")}'
        return {'ok': True, 'url': url}

    def open_external_url(self, url):
        if not url:
            return {'ok': False, 'error': self._t('err_url_empty', 'URL 为空')}
        try:
            import webbrowser
            webbrowser.open(url)
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}


# ============================================================
#  主 Api
# ============================================================
class Api:
    def __init__(self, web_dir, recovery_dir=None):
        self._web_dir = web_dir or ''
        if self._web_dir:
            self._app_root = os.path.dirname(os.path.abspath(self._web_dir))
        else:
            self._app_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self._window = None
        self._settings = Settings()
        self._current_file = ''
        self._current_content = ''
        self._picker_windows = []

        self._about_window = None
        self._help_window = None
        self._startup_file = ''

        # ★ v2.1.9：系统原生拖放路径缓存（Windows/macOS 由平台钩子写入，
        #   Linux 由 GTK drag-data-received 写入；页面 drop 时取走）
        self._pending_drop_paths = []
        self._pending_drop_ts = 0

        from app.asset_server import AssetServer
        self._asset_server = AssetServer(web_dir=self._web_dir)
        self._asset_port = self._asset_server.start()
        print(f'[MarkEase] asset server: http://127.0.0.1:{self._asset_port}')
        _log_event('asset_server_started', 'Asset server started',
                   port=self._asset_port)

        # 首次启动的系统集成（Windows ShellNew / Linux .desktop）
        try:
            reg_ver = int(self._settings.get('shell_new_registered', 0) or 0)
        except Exception:
            reg_ver = 0

        if reg_ver < CURRENT_SHELL_NEW_VERSION:
            try:
                r = platform.setup_file_associations_on_first_run()
                if r and r.get('ok') and not r.get('skipped'):
                    self._settings.set('shell_new_registered',
                                       CURRENT_SHELL_NEW_VERSION)
                    print(f'[MarkEase] shell-new registered '
                          f'(v{CURRENT_SHELL_NEW_VERSION}): {r.get("name")}')
                    _log_event('shell_new_registered',
                               'ShellNew registered on first run',
                               name=r.get('name'))
                elif r and r.get('skipped'):
                    print(f'[MarkEase] shell-new skipped: {r.get("reason")}')
            except Exception as e:
                print(f'[MarkEase] shell-new setup failed: {e}')
                _log_error('shell_new_setup_failed',
                           'file_assoc shell-new setup raised',
                           exception=e)

        # ★ 新增：关闭前的未保存检查状态
        self._is_dirty = False
        self._force_close = False
        # ★ WebView2 进程异常 reload 后，前端取一次恢复内容
        self._recovery_pending = False
        self._recovery_source = ''

        # ★ v2.2.0：磁盘草稿缓存 + 崩溃自动恢复。
        #   有 --crash-restart 传入的 recovery_dir 时接管该会话并加载草稿。
        try:
            cleanup_stale_sessions()
        except Exception:
            pass
        try:
            self._crash_cache = CrashRecoveryCache(recovery_dir)
        except Exception as _cache_err:
            self._crash_cache = None
            _log_error('crash_cache_init_failed',
                       'Crash recovery cache init failed',
                       exception=_cache_err)
        if recovery_dir and self._crash_cache is not None:
            try:
                draft = self._crash_cache.load_draft()
            except Exception:
                draft = None
            if draft is not None:
                self._current_content = draft.get('content') or ''
                self._current_file = draft.get('path') or ''
                self._is_dirty = True
                self._recovery_pending = True
                self._recovery_source = 'crash'
                try:
                    self._crash_cache.begin_restore()
                except Exception:
                    pass

    def set_window(self, window):
        self._window = window

    # ============================================================
    #  ★ v2.1.2：日志相关接口
    # ============================================================
    def get_log_dir(self):
        """
        返回日志目录绝对路径。日志系统未初始化时返回空字符串。
        """
        try:
            if _logging is None:
                return {'ok': False, 'path': '',
                        'error': 'logging module not available'}
            log_dir = _logging.get_log_dir()
            if not log_dir:
                return {'ok': False, 'path': '',
                        'error': 'log directory not initialized'}
            return {'ok': True, 'path': str(log_dir)}
        except Exception as e:
            return {'ok': False, 'path': '', 'error': str(e)}

    def open_logs_dir(self):
        """
        在系统文件管理器中打开日志目录。
        Windows: explorer /select,<file>  或 explorer <dir>
        macOS:   open <dir>
        Linux:   xdg-open <dir>
        """
        try:
            if _logging is None:
                return {'ok': False, 'error': 'logging module not available'}
            log_dir = _logging.get_log_dir()
            if not log_dir:
                return {'ok': False, 'error': 'log directory not initialized'}

            log_dir_str = str(log_dir)

            # 若目录不存在则尝试创建（例如首次启动尚未写入）
            try:
                os.makedirs(log_dir_str, exist_ok=True)
            except Exception:
                pass

            if not os.path.isdir(log_dir_str):
                return {'ok': False,
                        'error': 'log directory does not exist: %s'
                                 % log_dir_str}

            _log_event('open_logs_dir_requested',
                       'User opened logs directory',
                       path=log_dir_str)

            # 优先在文件管理器中选中当前日志文件（平台层决定是否支持）
            log_file = None
            try:
                lf = _logging.get_log_file()
                if lf and os.path.exists(str(lf)):
                    log_file = str(lf)
            except Exception:
                log_file = None

            platform.open_directory(log_dir_str, select_path=log_file)

            return {'ok': True, 'path': log_dir_str}
        except Exception as e:
            _log_error('open_logs_dir_failed',
                       'Failed to open logs directory',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    def log_frontend_error(self, payload):
        """
        接收前端上报的 JS 错误 / 未捕获 Promise 拒绝。
        payload 建议字段：
            {
                'message':   str,   # 错误信息
                'source':    str,   # 文件:行:列 或 'unhandledrejection'
                'lineno':    int,
                'colno':     int,
                'stack':     str,   # 堆栈
                'url':       str,   # 当前页面 URL
                'kind':      str,   # 'error' | 'unhandledrejection' | 'manual'
                'context':   dict,  # 额外上下文
            }
        返回 {'ok': True} 或 {'ok': False, 'error': ...}。
        """
        try:
            if _logging is None:
                return {'ok': False, 'error': 'logging module not available'}
            if not isinstance(payload, dict):
                payload = {'message': str(payload)}

            kind = str(payload.get('kind') or 'frontend_error')
            message = str(payload.get('message') or '')
            source = str(payload.get('source') or '')
            lineno = payload.get('lineno', 0)
            colno = payload.get('colno', 0)
            stack = str(payload.get('stack') or '')
            url = str(payload.get('url') or '')
            extra_ctx = payload.get('context') or {}

            # 组装异常对象以便记录 traceback（可选）
            exc_obj = None
            if stack:
                exc_obj = RuntimeError(message or 'frontend error')
                try:
                    exc_obj._mk_frontend_stack = stack  # noqa: SLF001
                except Exception:
                    pass

            ctx = {
                'kind': kind,
                'source': source,
                'lineno': lineno,
                'colno': colno,
                'page_url': url,
                'frontend_stack': stack,
            }
            if isinstance(extra_ctx, dict):
                ctx['extra'] = extra_ctx

            _log_error(
                'frontend_error',
                message=message or 'frontend error',
                exception=exc_obj,
                **ctx
            )
            return {'ok': True}
        except Exception as e:
            # 记录失败时不要再调用日志，避免死循环
            try:
                print(f'[MarkEase] log_frontend_error failed: {e}')
            except Exception:
                pass
            return {'ok': False, 'error': str(e)}

    def set_dirty(self, dirty):
        self._is_dirty = bool(dirty)
        return {'ok': True}

    def force_close(self):
        self._force_close = True
        # 主动关闭（保存后 / 选择不保存）不再保留崩溃草稿；
        # 同时标记为正常退出，避免 macOS 直接退出时守护进程误重启。
        try:
            self._crash_cache.mark_clean_exit()
        except Exception:
            pass
        try:
            self.close_all_pickers()
        except Exception:
            pass
        # macOS：不能从 JS API 线程调用 window.destroy()。
        # 该线程是非 daemon 线程，会卡在 Cocoa 销毁流程；解释器退出时
        # wait_for_thread_shutdown 会永久 join，表现为"不保存/保存后卡死"。
        if platform.is_macos and platform.quit_immediately():
            return {'ok': True}
        if self._window is not None:
            try:
                self._window.destroy()
            except Exception as e:
                print(f'[MarkEase] force_close failed: {e}')
                _log_error('force_close_failed',
                           'window.destroy raised',
                           exception=e)
        return {'ok': True}

    # ============================================================
    #  ★ v2.1.3：剪贴板读取（右键菜单 / 编辑菜单「粘贴」）
    # ============================================================
    def read_clipboard_text(self):
        """返回系统剪贴板中的纯文本。

        前端拿到文本后自行插入 CodeMirror / 预览编辑态，
        从而绕开 Chromium 对脚本粘贴的限制。
        """
        try:
            text = platform.read_clipboard_text()
            return {'ok': True, 'text': text or ''}
        except Exception as e:
            _log_error('clipboard_read_failed',
                       'read_clipboard_text failed',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    # ============================================================
    #  图片迁移工具
    # ============================================================
    def _is_local_abs_path(self, s):
        if not s:
            return False
        if re.match(r'^[A-Za-z]:[\\/]', s):
            return True
        if s.startswith('/') and not s.startswith('//'):
            return True
        return False

    def _is_under_dir(self, path, dir_path):
        try:
            p = os.path.normcase(os.path.abspath(path))
            d = os.path.normcase(os.path.abspath(dir_path))
            return p.startswith(d + os.sep) or p == d
        except Exception:
            return False

    def _unique_target_path(self, assets_dir, base, ext, src_data=None):
        target = os.path.join(assets_dir, base + ext)
        if not os.path.exists(target):
            return target, False
        if src_data is not None:
            try:
                with open(target, 'rb') as f:
                    if f.read() == src_data:
                        return target, True
            except Exception:
                pass
        counter = 1
        while True:
            cand = os.path.join(assets_dir, f'{base}-{counter}{ext}')
            if not os.path.exists(cand):
                return cand, False
            counter += 1

    def _migrate_images_to_doc_dir(self, content, doc_dir):
        """
        扫描 content 中的图片引用（Markdown + HTML），把所有可迁移到
        <doc_dir>/assets/ 的图片落盘，并改写 content 为相对路径。

        迁移对象：
          - data:image/...;base64,...  （第三方 HTML 转换产物）
          - 本地绝对路径图片（含 Temp 目录、其他 assets/ 目录）

        保持不动：
          - http(s)://、blob:、file:
          - 已在 <doc_dir>/assets/ 下的图片（仅改写为相对路径）
          - 相对路径

        返回 (new_content, migrated_count, migrated_paths)
        """
        if not content or not doc_dir:
            return content, 0, []

        doc_dir_abs = os.path.abspath(doc_dir)
        assets_dir = os.path.join(doc_dir_abs, 'assets')

        migrated_count = [0]
        migrated_paths = []

        def ensure_assets_dir():
            os.makedirs(assets_dir, exist_ok=True)

        def migrate_one(url):
            if not url:
                return None
            raw = url
            if raw.startswith('<') and raw.endswith('>'):
                raw = raw[1:-1]

            # 1) data URL → 落盘
            m = _DATA_URL_RE.match(raw)
            if m:
                try:
                    mime_sub = m.group(1).lower()
                    b64 = m.group(2)
                    data = base64.b64decode(b64)
                except Exception:
                    return None
                ext = _DATA_URL_EXT.get(mime_sub, '.png')
                base = 'image_' + hashlib.md5(data).hexdigest()[:10]
                ensure_assets_dir()
                target, already = self._unique_target_path(
                    assets_dir, base, ext, src_data=data)
                if not already:
                    try:
                        with open(target, 'wb') as f:
                            f.write(data)
                    except Exception:
                        return None
                try:
                    rel = os.path.relpath(target, doc_dir_abs).replace('\\', '/')
                except Exception:
                    rel = 'assets/' + os.path.basename(target)
                migrated_count[0] += 1
                migrated_paths.append(rel)
                return rel

            # 2) 本地绝对路径
            if self._is_local_abs_path(raw):
                src_abs = os.path.abspath(raw)
                if not os.path.isfile(src_abs):
                    return None
                # 已在 <doc_dir>/assets/ 下 → 只改写为相对路径
                if self._is_under_dir(src_abs, assets_dir):
                    try:
                        rel = os.path.relpath(src_abs, doc_dir_abs).replace('\\', '/')
                        return rel
                    except Exception:
                        return None
                # 复制到 assets/
                try:
                    with open(src_abs, 'rb') as f:
                        data = f.read()
                except Exception:
                    return None
                base_name, ext = os.path.splitext(os.path.basename(src_abs))
                if not ext:
                    ext = '.png'
                ext = ext.lower()
                ensure_assets_dir()
                target, already = self._unique_target_path(
                    assets_dir, base_name, ext, src_data=data)
                if not already:
                    try:
                        with open(target, 'wb') as f:
                            f.write(data)
                    except Exception:
                        return None
                try:
                    rel = os.path.relpath(target, doc_dir_abs).replace('\\', '/')
                except Exception:
                    rel = 'assets/' + os.path.basename(target)
                migrated_count[0] += 1
                migrated_paths.append(rel)
                return rel

            return None

        # 1) Markdown 图片语法
        def repl_md(match):
            head = match.group(1)
            space1 = match.group(2)
            url = match.group(3)
            rest = match.group(4) or ''
            tail = match.group(5)
            new_url = migrate_one(url)
            if new_url is None:
                return match.group(0)
            return f'{head}{space1}{new_url}{rest}{tail}'

        new_content = _MD_IMG_RE.sub(repl_md, content)

        # 2) HTML <img src="...">
        def repl_html(match):
            prefix = match.group(1)
            quote = match.group(2)
            url = match.group(3)
            rest = match.group(4)
            new_url = migrate_one(url)
            if new_url is None:
                return match.group(0)
            if new_url.startswith('<') and new_url.endswith('>'):
                new_url = new_url[1:-1]
            return f'{prefix}{quote}{new_url}{quote}{rest}'

        new_content = _HTML_IMG_RE.sub(repl_html, new_content)

        return new_content, migrated_count[0], migrated_paths

    # ---------- 启动文件 ----------
    def set_startup_file(self, path):
        self._startup_file = path or ''
        # Keep this in the in-memory ring buffer only.  If a later error is
        # logged, the sanitized event is included as context; a normal
        # launch no longer writes an INFO record to disk.
        _log_event('startup_file_queued', 'startup file received',
                   path=self._startup_file)
        return {'ok': True}

    def get_startup_file(self):
        if not self._startup_file:
            return {'ok': False}

        path = self._startup_file
        self._startup_file = ''

        try:
            ext = os.path.splitext(path)[1].lower()

            if ext == '.pdf':
                result = self._import_pdf_by_path(path)
                return result

            with open(path, 'r', encoding='utf-8') as f:
                content = f.read()
            self._current_file = path
            self._current_content = content
            self._record_recent_file(path)
            return {
                'ok': True,
                'path': path,
                'content': content,
                'imported': False,
            }
        except UnicodeDecodeError:
            try:
                with open(path, 'r', encoding='gbk', errors='replace') as f:
                    content = f.read()
                self._current_file = path
                self._current_content = content
                self._record_recent_file(path)
                return {
                    'ok': True,
                    'path': path,
                    'content': content,
                    'imported': False,
                    'encoding': 'gbk',
                }
            except Exception as e:
                _log_error('startup_file_read_failed',
                           'Failed to read startup file (gbk fallback)',
                           exception=e, path=path)
                return {'ok': False, 'error': str(e), 'path': path}
        except Exception as e:
            import traceback
            traceback.print_exc()
            _log_error('startup_file_read_failed',
                       'Failed to read startup file',
                       exception=e, path=path)
            return {'ok': False, 'error': str(e), 'path': path}

    # ---------- 路径工具 ----------
    def _get_base_dir(self):
        if getattr(sys, 'frozen', False):
            return sys._MEIPASS
        return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def _get_translations_dir(self):
        return os.path.join(self._get_base_dir(), 'resources', 'translations')

    def _get_help_dir(self):
        return os.path.join(self._get_base_dir(), 'docs', 'help')

    def _read_file_version(self):
        return _read_version_from_file()

    def _resolve_system_language(self):
        try:
            import locale
            lang = locale.getdefaultlocale()[0]
            if lang:
                return _normalize_lang_code(lang)
        except Exception:
            pass

        for env_key in ('LANG', 'LANGUAGE', 'LC_ALL', 'LC_MESSAGES'):
            val = os.environ.get(env_key)
            if val:
                return _normalize_lang_code(val.split('.')[0])

        return 'zh_CN'

    def frontend_ready(self):
        _log_event('frontend_ready', 'Frontend reported ready')
        return {'ok': True}

    def get_asset_base_url(self):
        return {'ok': True, 'url': f'http://127.0.0.1:{self._asset_port}'}

    # ---------- 多语言 ----------
    def get_translations(self, lang=None):
        try:
            if not lang or lang == 'system':
                lang = self._resolve_system_language()
            lang = _normalize_lang_code(lang)

            trans_dir = self._get_translations_dir()
            path = os.path.join(trans_dir, f'{lang}.json')

            if not os.path.exists(path):
                fallback = os.path.join(trans_dir, 'zh_CN.json')
                if os.path.exists(fallback):
                    path = fallback
                    lang = 'zh_CN'
                else:
                    return {'ok': False, 'error': '未找到翻译文件', 'lang': lang, 'dict': {}}

            with open(path, 'r', encoding='utf-8') as f:
                data = json.load(f)

            return {'ok': True, 'lang': lang, 'dict': data}
        except Exception as e:
            _log_error('get_translations_failed',
                       'Failed to load translations',
                       exception=e, lang=str(lang))
            return {'ok': False, 'error': str(e), 'lang': 'zh_CN', 'dict': {}}

    def get_help_doc(self, lang=None):
        """读取帮助文档 Markdown（按界面语言回退）。

        返回的 ``base_url`` 是本地资源服务上的 ``/help/`` 前缀，帮助窗口
        会把文档里的相对图片路径（``assets/<lang>/...``）拼到它后面。
        """
        try:
            requested = lang if lang else self._settings.get('language',
                                                             'system')
            if not requested or requested == 'system':
                requested = self._resolve_system_language()
            lang_code = _normalize_lang_code(requested)

            help_dir = self._get_help_dir()
            candidates = []
            for code in (lang_code, 'en_US', 'zh_CN'):
                if code and code not in candidates:
                    candidates.append(code)

            for code in candidates:
                path = os.path.join(help_dir, f'{code}.md')
                if not os.path.isfile(path):
                    continue
                with open(path, 'r', encoding='utf-8') as f:
                    markdown = f.read()
                return {
                    'ok': True,
                    'lang': code,
                    'requested': lang_code,
                    'markdown': markdown,
                    'base_url': f'http://127.0.0.1:{self._asset_port}/help/',
                    'version': _read_version_from_file(),
                }

            return {
                'ok': False,
                'error': '未找到帮助文档',
                'lang': lang_code,
                'markdown': '',
                'base_url': f'http://127.0.0.1:{self._asset_port}/help/',
            }
        except Exception as e:
            _log_error('get_help_doc_failed',
                       'Failed to load help document',
                       exception=e, lang=str(lang))
            return {'ok': False, 'error': str(e), 'lang': 'zh_CN',
                    'markdown': '', 'base_url': ''}

    def get_language(self):
        return self._settings.get('language', 'system')

    def set_language(self, language):
        self._settings.set('language', language)
        return True

    def restart_app(self):
        """macOS 切换语言后重启应用（重新构建原生菜单）。"""
        try:
            self._settings.save()
        except Exception:
            pass
        try:
            ok = platform.restart_app()
            if ok:
                # 主动重启前同样写入正常退出标记，避免崩溃守护进程把
                # 这次重启误判为崩溃，再额外拉起一个实例。
                try:
                    self.mark_clean_exit()
                except Exception:
                    pass
                return {'ok': True}
            return {'ok': False, 'error': '当前平台不支持自动重启'}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- 文件关联 ----------
    def set_as_default_program(self):
        try:
            return platform.set_as_default_program()
        except Exception as e:
            import traceback
            traceback.print_exc()
            _log_error('set_default_program_failed',
                       'platform.set_as_default_program raised',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    def register_shell_new(self):
        try:
            r = platform.register_shell_new()
            if r and r.get('ok'):
                self._settings.set('shell_new_registered',
                                   CURRENT_SHELL_NEW_VERSION)
            return r
        except Exception as e:
            import traceback
            traceback.print_exc()
            _log_error('register_shell_new_failed',
                       'platform.register_shell_new raised',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    def is_default_program(self):
        try:
            return {'ok': True, 'is_default': platform.is_default_program()}
        except Exception as e:
            return {'ok': False, 'is_default': False, 'error': str(e)}

    def get_default_program_display_name(self):
        try:
            return {'ok': True,
                    'name': platform.get_default_program_name()}
        except Exception as e:
            return {'ok': False, 'name': 'Markdown File', 'error': str(e)}

    # ---------- 平台信息（前端快捷键文案用） ----------
    def get_platform_info(self):
        return {
            'ok': True,
            'name': platform.name,
            'is_mac': bool(platform.is_macos),
            'is_windows': bool(platform.is_windows),
            'is_linux': bool(platform.is_linux),
            'modifier': '⌘' if platform.is_macos else 'Ctrl',
            'pdf_export': bool(platform.supports_pdf_export()),
        }

    # ---------- 检查更新 ----------
    def _fetch_latest_release(self):
        import urllib.request

        for env_key in (
            'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY',
            'http_proxy', 'https_proxy', 'all_proxy',
            'NO_PROXY', 'no_proxy',
        ):
            os.environ.pop(env_key, None)

        current = self._read_file_version()
        req = urllib.request.Request(
            GITHUB_RELEASES_API,
            headers={
                'User-Agent': f'MarkEase/{current}',
                'Accept': 'application/vnd.github+json',
            },
        )

        opener = net_utils.build_opener()
        with opener.open(req, timeout=15) as resp:
            raw = resp.read(1024 * 1024)
            data = json.loads(raw.decode('utf-8', errors='ignore'))
        return data

    def check_update(self, silent=False):
        now = int(time.time())
        try:
            current = self._read_file_version()
            data = self._fetch_latest_release()

            tag = data.get('tag_name') or data.get('name') or ''
            latest = str(tag).strip().lstrip('vV')
            if not latest:
                latest = current

            notes = data.get('body') or ''
            html_url = data.get('html_url') or GITHUB_RELEASES_PAGE
            name = data.get('name') or tag or f'v{latest}'
            published_at = data.get('published_at') or ''

            has_update = _parse_version(latest) > _parse_version(current)

            self._settings.set('last_update_check', now)

            return {
                'ok': True,
                'has_update': has_update,
                'current_version': current,
                'latest_version': latest,
                'notes': notes,
                'html_url': html_url,
                'name': name,
                'published_at': published_at,
                'silent': bool(silent),
            }
        except Exception as e:
            return {
                'ok': False,
                'has_update': False,
                'current_version': self._read_file_version(),
                'latest_version': '',
                'notes': '',
                'html_url': GITHUB_RELEASES_PAGE,
                'error': str(e),
                'silent': bool(silent),
            }

    def maybe_check_update(self):
        now = int(time.time())
        try:
            last = int(self._settings.get('last_update_check', 0) or 0)
        except Exception:
            last = 0

        if last > 0 and (now - last) < UPDATE_CHECK_INTERVAL:
            return {
                'ok': True,
                'skipped': True,
                'has_update': False,
                'current_version': self._read_file_version(),
                'latest_version': '',
                'notes': '',
                'html_url': GITHUB_RELEASES_PAGE,
            }

        result = self.check_update(silent=True)
        self._settings.set('last_update_check', now)
        return result

    # ---------- 下载图标 ----------
    def download_icon(self, url):
        if not url:
            return {'ok': False, 'error': 'URL 为空'}

        try:
            import urllib.request
            from urllib.parse import urlparse

            req = urllib.request.Request(
                url,
                headers={
                    'User-Agent': (
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                        'AppleWebKit/537.36 (KHTML, like Gecko) '
                        'Chrome/120.0.0.0 Safari/537.36'
                    ),
                },
            )
            with net_utils.urlopen(req, timeout=15) as resp:
                data = resp.read(10 * 1024 * 1024)
                content_type = resp.headers.get('Content-Type', '')

            ext = '.png'
            if 'jpeg' in content_type or 'jpg' in content_type:
                ext = '.jpg'
            elif 'gif' in content_type:
                ext = '.gif'
            elif 'webp' in content_type:
                ext = '.webp'
            elif 'svg' in content_type:
                ext = '.svg'
            elif 'icon' in content_type or 'ico' in content_type:
                ext = '.ico'

            parsed = urlparse(url)
            domain = parsed.hostname or 'icon'
            path_hash = hashlib.md5(url.encode()).hexdigest()[:8]
            base_name = domain.replace('.', '_') + '_' + path_hash
            filename = base_name + ext

            if not self._current_file:
                fd, tmp = tempfile.mkstemp(suffix=ext)
                os.close(fd)
                try:
                    with open(tmp, 'wb') as f:
                        f.write(data)
                except Exception as e:
                    return {'ok': False, 'error': str(e)}
                return {'ok': True, 'md_path': tmp.replace('\\', '/'),
                        'unsaved': True}

            doc_dir = os.path.dirname(os.path.abspath(self._current_file))
            assets_dir = os.path.join(doc_dir, 'assets')
            os.makedirs(assets_dir, exist_ok=True)
            target = os.path.join(assets_dir, filename)

            if os.path.exists(target):
                try:
                    with open(target, 'rb') as f:
                        existing = f.read()
                    if existing == data:
                        md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
                        return {'ok': True, 'md_path': md_path, 'unsaved': False}
                except Exception:
                    pass

                fd, tmp = tempfile.mkstemp(suffix=ext)
                os.close(fd)
                try:
                    with open(tmp, 'wb') as f:
                        f.write(data)
                except Exception as e:
                    return {'ok': False, 'error': str(e)}

                try:
                    tgt_size = os.path.getsize(target)
                except Exception:
                    tgt_size = 0

                return {
                    'ok': False,
                    'conflict': True,
                    'src_path': tmp,
                    'src_name': filename,
                    'src_size': len(data),
                    'target_path': target,
                    'target_name': filename,
                    'target_size': tgt_size,
                    'is_temp': True,
                }

            try:
                with open(target, 'wb') as f:
                    f.write(data)
            except Exception as e:
                return {'ok': False, 'error': str(e)}

            md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
            return {'ok': True, 'md_path': md_path, 'unsaved': False}

        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- 在文件管理器中打开并选中文件 ----------
    def reveal_in_explorer(self, path):
        if not path:
            return {'ok': False, 'error': '路径为空'}

        path = os.path.abspath(path)
        if not os.path.exists(path):
            return {'ok': False, 'error': '文件不存在：' + path}

        try:
            return platform.reveal(path)
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- 窗口控制 ----------
    def close_all_pickers(self):
        for w in list(self._picker_windows):
            try:
                w.destroy()
            except Exception:
                pass
        self._picker_windows.clear()
        self._about_window = None
        self._help_window = None
        return {'ok': True}

    def close_window(self):
        self.close_all_pickers()
        if self._window is None:
            return {'ok': False, 'error': '窗口未就绪'}
        if platform.is_macos:
            # 有未保存内容：交给前端「取消/不保存/保存」对话框，
            # 用户选择后再走 force_close()（macOS 用 os._exit 退出）。
            if self._is_dirty:
                try:
                    self._window.evaluate_js(
                        'window.onCloseRequested && '
                        'window.onCloseRequested()')
                except Exception as e:
                    _log_error('close_window_prompt_failed',
                               'onCloseRequested dispatch failed',
                               exception=e)
                return {'ok': True}
            # ★ 修复：⌘W / ⌘Q 走 quit_immediately（os._exit）时，
            #   必须先把会话标记为正常退出；否则崩溃守护进程会把这次
            #   正常关闭当成崩溃并自动重启窗口。
            try:
                self.mark_clean_exit()
            except Exception as e:
                _log_error('close_window_mark_clean_failed',
                           'mark_clean_exit before quit_immediately failed',
                           exception=e)
            if platform.quit_immediately():
                return {'ok': True}
        try:
            self._window.destroy()
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def open_external_url(self, url: str):
        if not url:
            return {'ok': False, 'error': 'URL 为空'}
        try:
            import webbrowser
            webbrowser.open(url)
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def open_search(self, text: str):
        """使用默认浏览器配置的默认搜索引擎搜索。"""
        query = str(text or '').strip()
        if not query:
            return {'ok': False, 'error': '搜索内容为空'}
        try:
            from urllib.parse import quote_plus
            family = self._default_browser_family()
            if family == 'firefox':
                import os
                import shutil
                import subprocess
                candidates = [
                    shutil.which('firefox'),
                    r'C:\Program Files\Mozilla Firefox\firefox.exe',
                    r'C:\Program Files (x86)\Mozilla Firefox\firefox.exe',
                    '/Applications/Firefox.app/Contents/MacOS/firefox',
                ]
                for exe in candidates:
                    if exe and os.path.isfile(exe):
                        subprocess.Popen([exe, '--search', query])
                        return {'ok': True}
            if family == 'safari':
                url = self._safari_search_url()
                if not url:
                    import subprocess
                    from urllib.parse import quote
                    subprocess.Popen([
                        'open', 'x-web-search://?' + quote(query, safe='')
                    ])
                    return {'ok': True}
            search_url = self._default_search_url()
            if not search_url:
                if platform.is_macos:
                    import subprocess
                    from urllib.parse import quote
                    subprocess.Popen([
                        'open', 'x-web-search://?' + quote(query, safe='')
                    ])
                    return {'ok': True}
                return {'ok': False, 'error': '无法读取默认搜索引擎'}
            if '{searchTerms}' in search_url:
                url = search_url.replace('{searchTerms}', quote_plus(query))
            else:
                sep = '&' if '?' in search_url else '?'
                url = search_url + sep + 'q=' + quote_plus(query)
            url = url.replace('{inputEncoding}', 'UTF-8')
            import webbrowser
            webbrowser.open(url)
            return {'ok': True, 'url': url}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def _default_browser_family(self):
        try:
            if platform.is_windows:
                import winreg
                key = winreg.OpenKey(
                    winreg.HKEY_CURRENT_USER,
                    r'Software\Microsoft\Windows\Shell\Associations'
                    r'\UrlAssociations\http\UserChoice')
                prog = str(winreg.QueryValueEx(key, 'ProgId')[0]).lower()
                if 'chrome' in prog:
                    return 'chrome'
                if 'edge' in prog:
                    return 'edge'
                if 'firefox' in prog:
                    return 'firefox'
            elif platform.is_linux:
                import subprocess
                name = subprocess.check_output(
                    ['xdg-settings', 'get', 'default-web-browser'],
                    text=True, stderr=subprocess.DEVNULL).lower()
                if 'firefox' in name:
                    return 'firefox'
                if 'edge' in name:
                    return 'edge'
                if 'chrome' in name or 'chromium' in name:
                    return 'chrome'
            elif platform.is_macos:
                import plistlib
                import subprocess
                raw = subprocess.check_output(
                    ['defaults', 'export',
                     'com.apple.LaunchServices/com.apple.launchservices.secure',
                     '-'], stderr=subprocess.DEVNULL)
                data = plistlib.loads(raw)
                for handler in data.get('LSHandlers', []):
                    if handler.get('LSHandlerURLScheme') != 'http':
                        continue
                    bundle = str(handler.get('LSHandlerRoleAll') or
                                 handler.get('LSHandlerRoleViewer') or '').lower()
                    if 'safari' in bundle:
                        return 'safari'
                    if 'firefox' in bundle:
                        return 'firefox'
                    if 'edge' in bundle:
                        return 'edge'
                    if 'chrome' in bundle or 'chromium' in bundle:
                        return 'chrome'
                    if 'brave' in bundle:
                        return 'chrome'
        except Exception:
            pass
        return ''

    def _chromium_search_url(self, family):
        import glob
        import json
        import os
        home = os.path.expanduser('~')
        local = os.environ.get('LOCALAPPDATA', '')
        appdata = os.environ.get('APPDATA', '')
        roots = []
        if platform.is_windows:
            if family == 'edge':
                roots = [os.path.join(local, 'Microsoft', 'Edge', 'User Data')]
            else:
                roots = [
                    os.path.join(local, 'Google', 'Chrome', 'User Data'),
                    os.path.join(local, 'Chromium', 'User Data'),
                    os.path.join(local, 'Microsoft', 'Edge', 'User Data'),
                    os.path.join(local, 'BraveSoftware', 'Brave-Browser',
                                 'User Data'),
                ]
        elif platform.is_macos:
            base = os.path.join(home, 'Library', 'Application Support')
            roots = [
                os.path.join(base, 'Google', 'Chrome'),
                os.path.join(base, 'Microsoft Edge'),
                os.path.join(base, 'Chromium'),
                os.path.join(base, 'BraveSoftware', 'Brave-Browser'),
            ]
        else:
            xdg = os.environ.get('XDG_CONFIG_HOME') or os.path.join(
                home, '.config')
            roots = [
                os.path.join(xdg, 'google-chrome'),
                os.path.join(xdg, 'chromium'),
                os.path.join(xdg, 'microsoft-edge'),
                os.path.join(xdg, 'BraveSoftware', 'Brave-Browser'),
            ]
        # 默认 Profile 优先，再扫描其他 Profile。
        candidates = []
        for root in roots:
            if not root or not os.path.isdir(root):
                continue
            pref = os.path.join(root, 'Default', 'Preferences')
            if os.path.isfile(pref):
                candidates.append(pref)
            candidates.extend(glob.glob(os.path.join(root, '*', 'Preferences')))
        seen = set()
        for path in candidates:
            if path in seen:
                continue
            seen.add(path)
            try:
                with open(path, 'r', encoding='utf-8', errors='replace') as f:
                    data = json.load(f)
                provider = data.get('default_search_provider_data') or {}
                for key in ('mirrored_template_url_data', 'template_url_data'):
                    info = provider.get(key) or {}
                    url = info.get('url') or info.get('search_url')
                    if url:
                        return str(url)
            except Exception:
                continue
        return ''

    def _firefox_search_url(self):
        import glob
        import os
        import re
        home = os.path.expanduser('~')
        roots = []
        if platform.is_windows:
            roots = [os.path.join(os.environ.get('APPDATA', ''),
                                  'Mozilla', 'Firefox', 'Profiles')]
        elif platform.is_macos:
            roots = [os.path.join(home, 'Library', 'Application Support',
                                  'Firefox', 'Profiles')]
        else:
            roots = [os.path.join(home, '.mozilla', 'firefox')]
        engines = {
            'google': 'https://www.google.com/search?q={searchTerms}',
            'bing': 'https://www.bing.com/search?q={searchTerms}',
            'duckduckgo': 'https://duckduckgo.com/?q={searchTerms}',
            'yahoo': 'https://search.yahoo.com/search?p={searchTerms}',
            'baidu': 'https://www.baidu.com/s?wd={searchTerms}',
            'yandex': 'https://yandex.com/search/?text={searchTerms}',
            'wikipedia': 'https://en.wikipedia.org/w/index.php?search={searchTerms}',
        }
        for root in roots:
            for prefs in glob.glob(os.path.join(root, '*', 'prefs.js')):
                try:
                    with open(prefs, 'r', encoding='utf-8', errors='replace') as f:
                        text = f.read()
                    m = re.search(
                        r'user_pref\("browser\.search\.defaultenginename[^"]*",\s*"([^"]+)"\)',
                        text)
                    if not m:
                        continue
                    name = m.group(1).strip().lower()
                    for key, url in engines.items():
                        if key in name:
                            return url
                except Exception:
                    continue
        return ''

    def _safari_search_url(self):
        import os
        import plistlib
        home = os.path.expanduser('~')
        paths = [
            os.path.join(home, 'Library', 'Preferences',
                         '.GlobalPreferences.plist'),
            os.path.join(home, 'Library', 'Preferences',
                         'com.apple.Safari.plist'),
        ]
        provider = ''
        for path in paths:
            try:
                with open(path, 'rb') as f:
                    data = plistlib.load(f)
                if not isinstance(data, dict):
                    continue
                web = data.get('NSPreferredWebServices') or {}
                if isinstance(web, dict):
                    search = web.get('NSWebServicesProviderWebSearch') or {}
                    if isinstance(search, dict):
                        provider = str(search.get('NSProviderIdentifier') or '')
                if not provider:
                    provider = str(data.get('SearchProviderIdentifier') or '')
                if provider:
                    break
            except Exception:
                continue
        p = provider.lower()
        if 'google' in p:
            return 'https://www.google.com/search?q={searchTerms}'
        if 'bing' in p:
            return 'https://www.bing.com/search?q={searchTerms}'
        if 'yahoo' in p:
            return 'https://search.yahoo.com/search?p={searchTerms}'
        if 'baidu' in p:
            return 'https://www.baidu.com/s?wd={searchTerms}'
        if 'duckduckgo' in p or 'duck' in p:
            return 'https://duckduckgo.com/?q={searchTerms}'
        if 'yandex' in p:
            return 'https://yandex.com/search/?text={searchTerms}'
        return ''

    def _default_search_url(self):
        family = self._default_browser_family()
        if family == 'safari':
            url = self._safari_search_url()
            if url:
                return url
            return ''
        if family == 'firefox':
            url = self._firefox_search_url()
            if url:
                return url
        url = self._chromium_search_url(family)
        if url:
            return url
        return self._firefox_search_url()

    # ---------- 关于 / 帮助窗口 ----------
    def _lookup_translation(self, key):
        """按当前界面语言查翻译键；找不到返回 None。"""
        try:
            lang = self._settings.get('language', 'system')
            if not lang or lang == 'system':
                lang = self._resolve_system_language()
            lang = _normalize_lang_code(lang)

            trans_dir = self._get_translations_dir()
            path = os.path.join(trans_dir, f'{lang}.json')
            if os.path.exists(path):
                with open(path, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                value = data.get(key)
                if value:
                    return str(value)
        except Exception:
            pass
        return None

    def _t(self, key, fallback=None):
        value = self._lookup_translation(key)
        return value if value is not None else (fallback if fallback is not None else key)

    def _get_translation(self, key, fallback):
        value = self._lookup_translation(key)
        return value if value is not None else fallback

    def _localize_message(self, msg):
        """把后端历史中文错误/警告转换为当前界面语言。"""
        if not isinstance(msg, str) or not msg:
            return msg

        key = _UI_ERROR_KEYS.get(msg)
        if key:
            return self._get_translation(key, msg)

        for prefix, prefix_key in _UI_ERROR_PREFIXES:
            if msg.startswith(prefix):
                translated = self._get_translation(prefix_key, prefix)
                return translated + msg[len(prefix):]

        for pattern, pattern_key in _UI_ERROR_PATTERNS:
            m = pattern.match(msg)
            if m:
                template = self._get_translation(pattern_key, msg)
                return template.replace('{size}', m.group(1))

        m = _UI_ASSOC_WARNING_RE.match(msg)
        if m:
            template = self._get_translation(
                'err_file_assoc_user_choice', msg)
            return template.replace('{ext}', m.group(1))

        return msg

    def _localize_result(self, result):
        if not isinstance(result, dict):
            return result
        err = result.get('error')
        if isinstance(err, str):
            result['error'] = self._localize_message(err)
        warnings = result.get('warnings')
        if isinstance(warnings, list):
            result['warnings'] = [
                self._localize_message(w) if isinstance(w, str) else w
                for w in warnings
            ]
        return result


    def _window_handle(self, window):
        try:
            native = getattr(window, 'native', None)
            cands = [native, getattr(native, 'window', None),
                     getattr(native, 'form', None),
                     getattr(native, 'webview', None)]
            for cand in cands:
                if cand is None:
                    continue
                for attr in ('Handle', 'handle'):
                    try:
                        value = getattr(cand, attr)
                    except Exception:
                        continue
                    if value:
                        try:
                            return int(value.ToInt64())
                        except Exception:
                            return int(value)
        except Exception:
            pass
        return None

    def _bring_window_to_front(self, window):
        """恢复并尽量把子窗口切到最前（帮助窗口被主窗口遮挡时使用）。"""
        if window is None:
            return False
        try:
            window.restore()
        except Exception:
            pass
        if platform.is_windows:
            try:
                import ctypes
                hwnd = self._window_handle(window)
                if hwnd:
                    user32 = ctypes.windll.user32
                    user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                    user32.BringWindowToTop(hwnd)
                    user32.SetForegroundWindow(hwnd)
                    return True
            except Exception:
                pass
        try:
            window.show()
            return True
        except Exception:
            return False

    def _child_window_center(self, width, height):
        # pywebview 的窗口几何最贴近当前真实位置，优先使用。
        try:
            wx = float(self._window.x)
            wy = float(self._window.y)
            ww = float(self._window.width)
            wh = float(self._window.height)
            if ww > 0 and wh > 0:
                return (int(round(wx + (ww - width) / 2)),
                        int(round(wy + (wh - height) / 2)))
        except Exception:
            pass
        try:
            pos = platform.child_window_position(self._window, width, height)
            if pos:
                return pos
        except Exception:
            pass
        try:
            info = self._window.evaluate_js(
                '({x: window.screenX, y: window.screenY,'
                ' w: window.outerWidth, h: window.outerHeight})')
            if isinstance(info, dict) and info.get('w'):
                return (int(info['x'] + (info['w'] - width) / 2),
                        int(info['y'] + (info['h'] - height) / 2))
        except Exception:
            pass
        return None

    def _get_about_window_title(self):
        return self._get_translation('about_title', '关于 MarkEase')

    def _get_help_window_title(self):
        return self._get_translation('help_title', 'MarkEase 帮助')

    def open_about_window(self):
        about_pos = self._child_window_center(520, 580)
        if self._about_window is not None:
            try:
                self._about_window.restore()
                if about_pos:
                    try:
                        self._about_window.move(about_pos[0], about_pos[1])
                    except Exception:
                        pass
                self._bring_window_to_front(self._about_window)
                return {'ok': True, 'focused': True}
            except Exception:
                self._about_window = None

        title = self._get_about_window_title()

        about_api = AboutApi(web_dir=self._web_dir, main_api=self)
        url = f'http://127.0.0.1:{self._asset_port}/web/about.html'

        about_window = None
        try:
            about_kwargs = dict(
                title=title,
                url=url,
                js_api=about_api,
                width=520,
                height=580,
                min_size=(460, 500),
                resizable=True,
                on_top=False,
            )
            if about_pos:
                about_kwargs['x'] = about_pos[0]
                about_kwargs['y'] = about_pos[1]
            about_window = webview.create_window(**about_kwargs)
        except TypeError:
            try:
                about_window = webview.create_window(
                    title=title,
                    url=url,
                    js_api=about_api,
                    width=520,
                    height=580,
                    min_size=(460, 500),
                    resizable=True,
                )
            except Exception as e:
                import traceback
                traceback.print_exc()
                _log_error('open_about_window_failed',
                           'about window create failed',
                           exception=e)
                return {'ok': False, 'error': str(e)}
        except Exception as e:
            import traceback
            traceback.print_exc()
            _log_error('open_about_window_failed',
                       'about window create failed',
                       exception=e)
            return {'ok': False, 'error': str(e)}

        about_api.set_window(about_window)
        self._about_window = about_window
        self._picker_windows.append(about_window)
        self._bring_window_to_front(about_window)

        def _on_closed():
            if self._about_window is about_window:
                self._about_window = None
            try:
                if about_window in self._picker_windows:
                    self._picker_windows.remove(about_window)
            except Exception:
                pass

        try:
            about_window.events.closed += _on_closed
        except Exception:
            pass

        return {'ok': True}

    def notify_about_refresh(self):
        w = self._about_window
        if w is None:
            return {'ok': False, 'skipped': True, 'reason': 'no about window'}
        try:
            w.evaluate_js(
                'window.__refreshFromMain && window.__refreshFromMain();'
            )
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- 帮助窗口 ----------
    def open_help_window(self):
        if self._help_window is not None:
            try:
                self._bring_window_to_front(self._help_window)
                return {'ok': True, 'focused': True}
            except Exception:
                self._help_window = None

        title = self._get_help_window_title()
        help_api = AboutApi(web_dir=self._web_dir, main_api=self)
        url = f'http://127.0.0.1:{self._asset_port}/web/help.html'

        help_window = None
        help_pos = None

        # 主窗口当前几何信息（优先取 pywebview 的实时属性，兼容多显示器）。
        main_rect = None
        try:
            wx = float(self._window.x)
            wy = float(self._window.y)
            ww = float(self._window.width)
            wh = float(self._window.height)
            if ww > 0 and wh > 0:
                main_rect = (wx, wy, ww, wh)
        except Exception:
            main_rect = None

        width, height = 1120, 780
        if main_rect:
            # 帮助窗口按主窗口大小适度收缩，并严格居中于主窗口。
            width = int(max(820, min(1120, round(main_rect[2] * 0.90))))
            height = int(max(560, min(780, round(main_rect[3] * 0.86))))
            help_pos = (
                int(round(main_rect[0] + (main_rect[2] - width) / 2)),
                int(round(main_rect[1] + (main_rect[3] - height) / 2)),
            )
        if not help_pos:
            try:
                help_pos = platform.child_window_position(
                    self._window, width, height)
            except Exception:
                help_pos = None
        if not help_pos:
            try:
                info = self._window.evaluate_js(
                    '({x: window.screenX, y: window.screenY,'
                    ' w: window.outerWidth, h: window.outerHeight})')
                if isinstance(info, dict) and info.get('w'):
                    help_pos = (int(info['x'] + (info['w'] - width) / 2),
                                int(info['y'] + (info['h'] - height) / 2))
            except Exception:
                help_pos = None

        try:
            help_kwargs = dict(
                title=title,
                url=url,
                js_api=help_api,
                width=width,
                height=height,
                min_size=(820, 560),
                resizable=True,
                on_top=False,
            )
            if help_pos:
                help_kwargs['x'] = help_pos[0]
                help_kwargs['y'] = help_pos[1]
            help_window = webview.create_window(**help_kwargs)
        except TypeError:
            try:
                help_window = webview.create_window(
                    title=title,
                    url=url,
                    js_api=help_api,
                    width=width,
                    height=height,
                    min_size=(820, 560),
                    resizable=True,
                )
            except Exception as e:
                _log_error('open_help_window_failed',
                           'help window create failed',
                           exception=e)
                return {'ok': False, 'error': str(e)}
        except Exception as e:
            _log_error('open_help_window_failed',
                       'help window create failed',
                       exception=e)
            return {'ok': False, 'error': str(e)}

        help_api.set_window(help_window)
        self._help_window = help_window
        self._picker_windows.append(help_window)
        self._bring_window_to_front(help_window)

        def _on_closed():
            if self._help_window is help_window:
                self._help_window = None
            try:
                if help_window in self._picker_windows:
                    self._picker_windows.remove(help_window)
            except Exception:
                pass

        try:
            help_window.events.closed += _on_closed
        except Exception:
            pass

        return {'ok': True}

    def notify_help_refresh(self):
        w = self._help_window
        if w is None:
            return {'ok': False, 'skipped': True, 'reason': 'no help window'}
        try:
            w.evaluate_js(
                'window.__refreshFromMain && window.__refreshFromMain();'
            )
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- 图片选择弹窗 ----------
    def open_image_picker(self):
        from app.image_picker import ImagePickerApi

        self.close_all_pickers()

        picker_api = ImagePickerApi(
            web_dir=self._web_dir,
            doc_path=self._current_file or '',
            main_api=self,
        )

        html_path = os.path.join(self._web_dir, 'image_picker.html')
        if not os.path.exists(html_path):
            return {'ok': False, 'error': '缺少 web/image_picker.html'}

        # ★ 必须走 asset server 的 HTTP 地址，不能用本地文件路径。
        #   WKWebView 对 file:// 的子资源（css/js）限制更多，第二个窗口
        #   用 file:// 打开时在 macOS 上是白屏；主窗口 / 关于窗口都是 HTTP，
        #   只有这里用了文件路径，所以只有"插入图片"窗口会白。
        picker_url = (f'http://127.0.0.1:{self._asset_port}'
                      f'/web/image_picker.html')
        # 子窗口尽量放在主窗口正中（Windows 默认会跑到屏幕左上角）
        picker_x = picker_y = None
        # 优先用页面里的 screenX/screenY（真实屏幕坐标，自动适配 DPI）
        if getattr(platform, 'is_windows', False):
            try:
                info = self._window.evaluate_js(
                    '({x: window.screenX, y: window.screenY,'
                    ' w: window.outerWidth, h: window.outerHeight})')
                if isinstance(info, dict) and info.get('w'):
                    picker_x = int(info['x'] + (info['w'] - 960) / 2)
                    picker_y = int(info['y'] + (info['h'] - 640) / 2)
            except Exception:
                picker_x = picker_y = None
        if picker_x is None:
            try:
                pos = platform.child_window_position(self._window, 960, 640)
                if pos:
                    picker_x, picker_y = pos
            except Exception:
                picker_x = picker_y = None

        try:
            picker_kwargs = dict(
                title=self._get_translation('insert_image', '插入图片'),
                url=picker_url,
                js_api=picker_api,
                width=960,
                height=640,
                min_size=(720, 480),
            )
            if picker_x is not None and picker_y is not None:
                picker_kwargs['x'] = picker_x
                picker_kwargs['y'] = picker_y
            picker_window = webview.create_window(**picker_kwargs)
            picker_api.set_window(picker_window)
            self._picker_windows.append(picker_window)
            return {'ok': True}
        except Exception as e:
            import traceback
            traceback.print_exc()
            _log_error('open_image_picker_failed',
                       'image picker window create failed',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    # ---------- 拖拽导入 ----------
    def read_markdown_file(self, path):
        """拖入 .md 时直接读取内容并打开（原生拖放只给路径）。"""
        try:
            if not path or not os.path.isfile(path):
                return {'ok': False, 'error': '文件不存在'}
            ext = os.path.splitext(path)[1].lower()
            if ext not in ('.md', '.markdown', '.mdown', '.mkd', '.txt'):
                return {'ok': False, 'error': '不是 Markdown 文件'}
            with open(path, 'r', encoding='utf-8', errors='replace') as f:
                content = f.read()
            try:
                self._crash_cache.clear_draft()
            except Exception:
                pass
            return {'ok': True, 'path': path, 'content': content}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def take_native_drop(self, wait_ms=0):
        """取走平台钩子缓存的原生文件路径。

        页面自己的 drop 事件（真正松手）里调用它，避免"文件拖过窗口就被
        导入"。缓存带时间戳，超过 15 秒视为过期（防止拖着经过后残留）。

        Windows / macOS 的原生路径由 pywebview 在 drop 之后异步转发，比
        页面的 drop 事件稍晚一点到达；``wait_ms`` 允许页面短暂等待（最多
        3 秒），拿到路径后仍走与 Linux 相同的 importDroppedPaths 入口。
        """
        import time as _time

        try:
            wait = int(wait_ms or 0)
        except Exception:
            wait = 0
        wait = max(0, min(wait, 3000))
        deadline = _time.time() + wait / 1000.0

        while True:
            paths = list(getattr(self, '_pending_drop_paths', []) or [])
            ts = getattr(self, '_pending_drop_ts', 0) or 0

            if paths:
                self._pending_drop_paths = []
                self._pending_drop_ts = 0
                if (_time.time() - ts) > 15:
                    # 过期缓存：继续等待本次拖放的新路径（wait_ms > 0 时）
                    if _time.time() >= deadline:
                        return {'ok': True, 'paths': []}
                    _time.sleep(0.02)
                    continue
                return {'ok': True, 'paths': paths}

            if _time.time() >= deadline:
                return {'ok': True, 'paths': []}
            _time.sleep(0.02)

    def import_dropped_file(self, path):
        if not path:
            return {'ok': False, 'error': '空路径'}
        path = os.path.abspath(path)
        if not os.path.isfile(path):
            return {'ok': False, 'error': '文件不存在'}
        ext = os.path.splitext(path)[1].lower()
        if ext not in IMAGE_EXTS:
            return {'ok': False, 'error': '不是支持的图片格式'}

        if not self._current_file:
            return {'ok': True, 'md_path': path.replace('\\', '/'),
                    'unsaved': True}

        doc_dir = os.path.dirname(os.path.abspath(self._current_file))
        assets_dir = os.path.join(doc_dir, 'assets')
        os.makedirs(assets_dir, exist_ok=True)

        base, ext_norm = _sanitize_image_name(os.path.basename(path))
        target = os.path.join(assets_dir, base + ext_norm)

        if os.path.exists(target):
            try:
                if os.path.samefile(path, target):
                    md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
                    return {'ok': True, 'md_path': md_path, 'unsaved': False,
                            'reused': True}
            except Exception:
                pass
            try:
                src_size = os.path.getsize(path)
                tgt_size = os.path.getsize(target)
            except Exception:
                src_size = tgt_size = 0
            return {
                'ok': False,
                'conflict': True,
                'src_path': path,
                'src_name': os.path.basename(path),
                'src_size': src_size,
                'target_path': target,
                'target_name': os.path.basename(target),
                'target_size': tgt_size,
            }

        try:
            shutil.copy2(path, target)
        except Exception as e:
            return {'ok': False, 'error': str(e)}
        md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
        return {'ok': True, 'md_path': md_path, 'unsaved': False}

    def import_dropped_bytes(self, filename, data_bytes):
        if not data_bytes:
            return {'ok': False, 'error': '空数据'}
        try:
            data = bytes(data_bytes)
        except Exception as e:
            return {'ok': False, 'error': f'数据转换失败: {e}'}

        if len(data) > MAX_IMAGE_SIZE:
            return {'ok': False,
                    'error': f'图片超过 {MAX_IMAGE_SIZE // 1024 // 1024}MB'}

        base, ext = _sanitize_image_name(os.path.basename(filename or 'image.png'))

        if not self._current_file:
            tmp = _temp_image_path(base, ext)
            try:
                with open(tmp, 'wb') as f:
                    f.write(data)
            except Exception as e:
                return {'ok': False, 'error': str(e)}
            return {'ok': True, 'md_path': tmp.replace('\\', '/'),
                    'unsaved': True}

        doc_dir = os.path.dirname(os.path.abspath(self._current_file))
        assets_dir = os.path.join(doc_dir, 'assets')
        os.makedirs(assets_dir, exist_ok=True)
        target = os.path.join(assets_dir, base + ext)

        if os.path.exists(target):
            try:
                with open(target, 'rb') as f:
                    existing = f.read()
                if existing == data:
                    md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
                    return {'ok': True, 'md_path': md_path, 'unsaved': False,
                            'reused': True}
            except Exception:
                pass

            tmp = _temp_image_path(base, ext)
            try:
                with open(tmp, 'wb') as f:
                    f.write(data)
            except Exception as e:
                return {'ok': False, 'error': str(e)}
            try:
                tgt_size = os.path.getsize(target)
            except Exception:
                tgt_size = 0
            return {
                'ok': False,
                'conflict': True,
                'src_path': tmp,
                'src_name': os.path.basename(filename or 'image' + ext),
                'src_size': len(data),
                'target_path': target,
                'target_name': os.path.basename(target),
                'target_size': tgt_size,
                'is_temp': True,
            }

        try:
            with open(target, 'wb') as f:
                f.write(data)
        except Exception as e:
            return {'ok': False, 'error': str(e)}
        md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
        return {'ok': True, 'md_path': md_path, 'unsaved': False}

    def resolve_dropped_conflict(self, src_path, action):
        if not src_path or not os.path.isfile(src_path):
            return {'ok': False, 'error': '文件不存在'}
        if action not in ('replace', 'keep_both', 'cancel'):
            return {'ok': False, 'error': '未知操作'}
        if action == 'cancel':
            if _is_in_temp_dir(src_path):
                try:
                    os.remove(src_path)
                except Exception:
                    pass
            return {'ok': False, 'cancelled': True}

        if not self._current_file:
            return {'ok': False, 'error': '文档未保存'}

        doc_dir = os.path.dirname(os.path.abspath(self._current_file))
        assets_dir = os.path.join(doc_dir, 'assets')
        os.makedirs(assets_dir, exist_ok=True)

        base, ext = _sanitize_image_name(os.path.basename(src_path))
        target = os.path.join(assets_dir, base + ext)

        try:
            if action == 'replace':
                shutil.copy2(src_path, target)
                md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
            else:
                counter = 1
                while True:
                    new_target = os.path.join(
                        assets_dir, f'{base}-{counter}{ext}')
                    if not os.path.exists(new_target):
                        break
                    counter += 1
                shutil.copy2(src_path, new_target)
                md_path = os.path.relpath(new_target, doc_dir).replace('\\', '/')

            if _is_in_temp_dir(src_path):
                try:
                    os.remove(src_path)
                except Exception:
                    pass

            return {'ok': True, 'md_path': md_path, 'unsaved': False}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def import_dropped_url(self, url):
        if not url:
            return {'ok': False, 'error': '空 URL'}
        from app.image_picker import ImagePickerApi
        picker = ImagePickerApi(
            web_dir=self._web_dir,
            doc_path=self._current_file or '',
            main_api=self,
        )
        return picker.import_network_image(url)

    # ---------- 当前文件同步 ----------
    def set_current_file(self, path):
        self._current_file = path or ''
        self._record_recent_file(self._current_file)
        # 文件生命周期切换（保存 / 打开 / 新建 / 导入）后，旧草稿不再需要
        try:
            self._crash_cache.clear_draft()
        except Exception:
            pass
        return {'ok': True}

    # ---------- 最近打开 ----------
    def _normalize_recent_path(self, path):
        if not path:
            return ''
        try:
            p = os.path.normpath(os.path.abspath(os.path.expanduser(str(path))))
        except Exception:
            return ''
        if os.path.splitext(p)[1].lower() not in ('.md', '.markdown'):
            return ''
        return p

    def _record_recent_file(self, path):
        p = self._normalize_recent_path(path)
        if not p or not os.path.isfile(p):
            return
        raw = self._settings.get('recent_files', [])
        if not isinstance(raw, list):
            raw = []
        items = []
        seen = set()
        for old in raw:
            q = self._normalize_recent_path(old)
            if not q or not os.path.isfile(q):
                continue
            key = os.path.normcase(q)
            if key in seen:
                continue
            seen.add(key)
            items.append(q)
        key = os.path.normcase(p)
        items = [p] + [x for x in items if os.path.normcase(x) != key]
        self._settings.set('recent_files', items[:RECENT_FILES_LIMIT])

    def _remove_recent_file(self, path):
        p = self._normalize_recent_path(path)
        if not p:
            return
        key = os.path.normcase(p)
        raw = self._settings.get('recent_files', [])
        if not isinstance(raw, list):
            raw = []
        items = [x for x in raw
                 if self._normalize_recent_path(x) and
                 os.path.normcase(self._normalize_recent_path(x)) != key]
        self._settings.set('recent_files', items[:RECENT_FILES_LIMIT])

    def get_recent_files(self):
        raw = self._settings.get('recent_files', [])
        if not isinstance(raw, list):
            raw = []
        items = []
        seen = set()
        changed = False
        for old in raw:
            q = self._normalize_recent_path(old)
            if not q or not os.path.isfile(q):
                changed = True
                continue
            key = os.path.normcase(q)
            if key in seen:
                changed = True
                continue
            seen.add(key)
            items.append(q)
        items = items[:RECENT_FILES_LIMIT]
        if changed or len(items) != len(raw):
            self._settings.set('recent_files', items)
        return {
            'ok': True,
            'items': [{
                'path': p,
                'name': os.path.basename(p),
                'dir': os.path.dirname(p),
            } for p in items],
        }

    def open_recent_file(self, path):
        p = self._normalize_recent_path(path)
        if not p:
            return {'ok': False, 'error': '文件不存在',
                    'error_key': 'err_file_not_found'}
        if not os.path.isfile(p):
            self._remove_recent_file(p)
            return {'ok': False, 'error': '文件不存在',
                    'error_key': 'err_file_not_found'}
        try:
            try:
                with open(p, 'r', encoding='utf-8') as f:
                    content = f.read()
                encoding = 'utf-8'
            except UnicodeDecodeError:
                with open(p, 'r', encoding='gbk', errors='replace') as f:
                    content = f.read()
                encoding = 'gbk'
            self._current_file = p
            self._current_content = content
            try:
                self._crash_cache.clear_draft()
            except Exception:
                pass
            self._record_recent_file(p)
            return {
                'ok': True,
                'path': p,
                'content': content,
                'encoding': encoding,
                'imported': False,
            }
        except Exception as e:
            _log_error('open_recent_file_failed',
                       'Failed to open recent file',
                       exception=e, path=p)
            return {'ok': False, 'error': str(e),
                    'error_key': 'err_file_not_found'}

    def clear_recent_files(self):
        self._settings.set('recent_files', [])
        return {'ok': True}

    # ---------- 文件 ----------
    def open_file_dialog(self):
        if self._window is None:
            return {'ok': False, 'error': '窗口未就绪'}

        # ★ v2.2.2：记录对话框打开/关闭，便于把 WebView2 崩溃与对话框操作关联
        try:
            _log_event('file_dialog_open', 'Opening system file dialog',
                       kind='open')
        except Exception:
            pass
        result = self._window.create_file_dialog(
            _OPEN_DIALOG,
            allow_multiple=False,
            file_types=(
                self._get_translation('file_filter_markdown_open',
                                      'Markdown 文件 (*.md;*.markdown)'),
                self._get_translation('file_filter_pdf', 'PDF 文件 (*.pdf)'),
                self._get_translation('file_filter_html_open',
                                      'HTML 文件 (*.html;*.htm)'),
                self._get_translation('file_filter_all', '所有文件 (*.*)')
            )
        )
        try:
            _log_event('file_dialog_closed', 'System file dialog closed',
                       kind='open', picked=bool(result))
        except Exception:
            pass
        if not result:
            return {'ok': False, 'cancelled': True}

        path = result[0]
        ext = os.path.splitext(path)[1].lower()

        if ext == '.pdf':
            return self._import_pdf_by_path(path)

        if ext in ('.html', '.htm'):
            r = _import_html_impl(path)
            if r and r.get('ok'):
                r['path'] = path
                r['imported'] = True
            return r

        try:
            with open(path, 'r', encoding='utf-8') as f:
                content = f.read()
            self._current_file = path
            self._current_content = content
            self._record_recent_file(path)
            try:
                self._crash_cache.clear_draft()
            except Exception:
                pass
            return {'ok': True, 'path': path, 'content': content}
        except Exception as e:
            _log_error('open_file_dialog_failed',
                       'Failed to read file',
                       exception=e, path=path)
            return {'ok': False, 'error': str(e)}

    def save_file(self, content):
        if not self._current_file:
            return self.save_file_as(content)
        try:
            doc_dir = os.path.dirname(os.path.abspath(self._current_file))
            new_content, migrated, _ = self._migrate_images_to_doc_dir(
                content, doc_dir)
            with open(self._current_file, 'w', encoding='utf-8') as f:
                f.write(new_content)
            self._current_content = new_content
            self._record_recent_file(self._current_file)
            try:
                self._crash_cache.clear_draft()
            except Exception:
                pass
            return {
                'ok': True,
                'path': self._current_file,
                'content': new_content,
                'migrated_images': migrated,
            }
        except Exception as e:
            _log_error('save_file_failed', 'save_file raised',
                       exception=e, path=self._current_file)
            return {'ok': False, 'error': str(e)}

    def save_file_as(self, content):
        if self._window is None:
            return {'ok': False, 'error': '窗口未就绪'}

        try:
            _log_event('file_dialog_open', 'Opening system save dialog',
                       kind='save')
        except Exception:
            pass
        result = self._window.create_file_dialog(
            _SAVE_DIALOG,
            save_filename=self._get_translation('untitled_filename', '未命名.md'),
            file_types=(
                self._get_translation('file_filter_markdown_save',
                                      'Markdown 文件 (*.md)'),
                self._get_translation('file_filter_pdf', 'PDF 文件 (*.pdf)'),
                self._get_translation('file_filter_all', '所有文件 (*.*)')
            )
        )
        try:
            _log_event('file_dialog_closed', 'System save dialog closed',
                       kind='save', picked=bool(result))
        except Exception:
            pass
        if not result:
            return {'ok': False, 'cancelled': True}

        path = result if isinstance(result, str) else result[0]
        ext = os.path.splitext(path)[1].lower()

        if ext == '.pdf':
            if not platform.supports_pdf_export():
                return {'ok': False, 'error': '当前系统缺少 PDF 导出组件'}
            return self._export_pdf_to_path(content, path)

        if not path.lower().endswith(('.md', '.markdown')):
            path += '.md'
        try:
            doc_dir = os.path.dirname(os.path.abspath(path))
            new_content, migrated, _ = self._migrate_images_to_doc_dir(
                content, doc_dir)
            with open(path, 'w', encoding='utf-8') as f:
                f.write(new_content)
            self._current_file = path
            self._current_content = new_content
            self._record_recent_file(path)
            try:
                self._crash_cache.clear_draft()
            except Exception:
                pass
            return {
                'ok': True,
                'path': path,
                'content': new_content,
                'migrated_images': migrated,
            }
        except Exception as e:
            _log_error('save_file_as_failed', 'save_file_as raised',
                       exception=e, path=path)
            return {'ok': False, 'error': str(e)}

    def get_current_file(self):
        return self._current_file

    def update_content(self, content):
        self._current_content = content
        try:
            doc_dir = ''
            if self._current_file:
                doc_dir = os.path.dirname(os.path.abspath(self._current_file))
            self._crash_cache.note_content(
                content, self._current_file, doc_dir)
        except Exception:
            pass
        return True

    # ---------- 崩溃恢复 ----------
    def start_crash_guardian(self):
        """启动独立守护进程；主进程崩溃后自动重启并恢复草稿。"""
        try:
            if self._crash_cache is None:
                return {'ok': False, 'error': 'crash cache unavailable'}
            ok = start_guardian(self._crash_cache.dir, os.getpid())
            _log_event('crash_guardian_started',
                       'Crash recovery guardian started',
                       ok=bool(ok), session_dir=self._crash_cache.dir)
            print('[MarkEase][crash] guardian started: %s' % bool(ok))
            return {'ok': bool(ok), 'dir': self._crash_cache.dir}
        except Exception as e:
            _log_error('start_crash_guardian_failed',
                       'start_crash_guardian raised', exception=e)
            return {'ok': False, 'error': str(e)}

    def flush_recovery_cache(self):
        try:
            self._crash_cache.flush()
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def clear_recovery_cache(self):
        try:
            self._crash_cache.clear_draft()
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def mark_clean_exit(self):
        try:
            self._crash_cache.mark_clean_exit()
            return {'ok': True}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def _take_orphan_draft(self):
        """正常启动时若发现上次异常退出留下的草稿，接管并返回。"""
        try:
            pending = find_pending_sessions(self._crash_cache.dir)
        except Exception:
            pending = []
        if not pending:
            return None
        item = pending[0]
        content = item.get('content') or ''
        meta = item.get('meta') or {}
        file_path = meta.get('file_path') or ''
        doc_dir = meta.get('doc_dir') or ''
        if not content and not file_path:
            # 没有实际内容，清掉，避免下次再次询问
            try:
                import shutil
                shutil.rmtree(item.get('dir') or '', ignore_errors=True)
            except Exception:
                pass
            return None

        self._current_content = content
        self._current_file = file_path
        self._is_dirty = True
        self._recovery_pending = False
        self._recovery_source = ''
        # 接管到当前会话，确保下一次崩溃仍能恢复
        try:
            self._crash_cache.note_content(content, file_path, doc_dir)
            self._crash_cache.flush()
            import shutil
            shutil.rmtree(item.get('dir') or '', ignore_errors=True)
        except Exception:
            pass
        _log_event('crash_recovery_orphan',
                   'Took orphan crash recovery draft',
                   path=file_path, length=len(content))
        return {
            'ok': True,
            'content': content,
            'path': file_path,
            'doc_dir': doc_dir,
            'dirty': True,
            'source': 'orphan',
        }

    def take_recovery_state(self, allow_orphan=True):
        """
        页面 reload / 崩溃重启后，由前端调用一次：
        返回缓存中的最新编辑内容，并清除恢复标记。
        正常启动时若存在上次异常退出的草稿，也会在这里自动接管；
        ``allow_orphan=False`` 时不会用旧草稿覆盖刚打开的文件。
        """
        try:
            if self._crash_cache is None:
                return {'ok': False}
            if not self._recovery_pending:
                if not allow_orphan:
                    return {'ok': False}
                orphan = self._take_orphan_draft()
                if orphan:
                    print('[MarkEase][crash] took orphan draft: len=%s'
                          % len(orphan.get('content') or ''))
                    return orphan
                return {'ok': False}
            self._recovery_pending = False

            path = self._current_file or ''
            doc_dir = ''
            if path:
                try:
                    doc_dir = os.path.dirname(os.path.abspath(path))
                except Exception:
                    doc_dir = ''

            source = self._recovery_source or 'reload'
            self._recovery_source = ''

            if source in ('crash', 'orphan'):
                _log_event('crash_recovery_restored',
                           'Restored unsaved content after crash',
                           source=source, path=path,
                           length=len(self._current_content or ''))

            print('[MarkEase][crash] frontend took recovery state: '
                  'source=%s path=%s dirty=%s len=%s'
                  % (source, path or '<none>', bool(self._is_dirty),
                     len(self._current_content or '')))

            return {
                'ok': True,
                'content': self._current_content or '',
                'path': path,
                'doc_dir': doc_dir,
                'dirty': bool(self._is_dirty),
                'source': source,
            }
        except Exception as e:
            _log_error('take_recovery_state_failed',
                       'take_recovery_state raised',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    # ---------- PDF ----------
    def import_pdf_dialog(self):
        if self._window is None:
            return {'ok': False, 'error': '窗口未就绪'}

        result = self._window.create_file_dialog(
            _OPEN_DIALOG,
            allow_multiple=False,
            file_types=(
                self._get_translation('file_filter_pdf', 'PDF 文件 (*.pdf)'),
                self._get_translation('file_filter_all', '所有文件 (*.*)')
            )
        )
        if not result:
            return {'ok': False, 'cancelled': True}

        return self._import_pdf_by_path(result[0])

    def _import_pdf_by_path(self, path: str):
        """
        ★ 本轮修订：
          - PDF 内图片落盘到 <pdf_dir>/assets/
          - MD 里用相对路径 assets/image_NNN.png
          - doc_dir 设为 <pdf_dir>
        """
        from converters.pdf_importer import PdfImporter
        if not PdfImporter.is_available():
            return {'ok': False, 'error': 'PyMuPDF 未安装，无法导入 PDF'}

        try:
            pdf_dir = os.path.dirname(os.path.abspath(path))
            assets_dir = os.path.join(pdf_dir, 'assets')

            markdown_text = PdfImporter.convert(
                path,
                image_placeholder=self._get_translation(
                    'pdf_image_placeholder', '[图片]'),
                image_dir_override=assets_dir,   # ★ 图片落盘到 <pdf_dir>/assets/
            )
        except Exception as e:
            import traceback
            traceback.print_exc()
            _log_error('import_pdf_failed', 'PDF parse failed',
                       exception=e, path=path)
            return {'ok': False, 'error': f'PDF 解析失败: {e}'}

        if not markdown_text.strip():
            return {'ok': False, 'error': 'PDF 无可提取文本'}

        self._current_file = ''
        self._current_content = markdown_text
        return {
            'ok': True,
            'path': '',
            'content': markdown_text,
            'source_pdf': path,
            'doc_dir': pdf_dir,
            'imported': True,
        }

    # ============================================================
    #  图片加载等待（PDF 导出用）
    # ============================================================
    def _wait_images_loaded(self, timeout_sec=15.0):
        if self._window is None:
            return

        poll_js = (
            "(function(){ "
            "var imgs = document.querySelectorAll('#preview img[src]'); "
            "var total = 0; var loaded = 0; "
            "imgs.forEach(function(img){ "
            "  var s = img.getAttribute('src') || ''; "
            "  if (!s) return; "
            "  total++; "
            "  if (img.complete && img.naturalWidth > 0) loaded++; "
            "}); "
            "return JSON.stringify({ total: total, loaded: loaded }); "
            "})()"
        )

        time.sleep(0.3)
        elapsed = 0.3
        interval = 0.15

        while elapsed < timeout_sec:
            try:
                raw = self._window.evaluate_js(poll_js)
            except Exception as e:
                print(f'[MarkEase] _wait_images_loaded poll failed: {e}')
                _log_error('wait_images_poll_failed',
                           'evaluate_js poll raised',
                           exception=e)
                break
            if not raw:
                break
            try:
                data = json.loads(raw)
            except Exception:
                break
            try:
                total = int(data.get('total', 0))
                loaded = int(data.get('loaded', 0))
            except Exception:
                break

            if total == 0 or loaded >= total:
                break

            time.sleep(interval)
            elapsed += interval

        time.sleep(0.2)

    def _default_export_name(self, ext, content=''):
        """导出默认文件名：优先沿用当前文档名；未保存过则取第一行文字。"""
        base = ''
        if self._current_file:
            base = os.path.splitext(os.path.basename(self._current_file))[0]
        if not base:
            for line in (content or '').splitlines():
                text = re.sub(r'^[#>*\-+\s`]+', '', line).strip()
                text = re.sub(r'[*_~`\[\]()<>]', '', text)
                text = re.sub(r'[\\/:*?"|]', '_', text).strip()
                if text:
                    base = text[:60]
                    break
        return (base or self._get_translation('untitled', '未命名')) + ext

    def _export_pdf_to_path(self, content, pdf_path):
        if self._window is None:
            return {'ok': False, 'error': '窗口未就绪'}
        if not platform.supports_pdf_export():
            return {'ok': False, 'error': '当前系统缺少 PDF 导出组件'}

        pdf_path = os.path.abspath(pdf_path)
        if not pdf_path.lower().endswith('.pdf'):
            pdf_path += '.pdf'

        if os.path.exists(pdf_path):
            try:
                os.remove(pdf_path)
            except Exception:
                pass

        # 等待所有预览图片加载完成
        try:
            self._wait_images_loaded(timeout_sec=15.0)
        except Exception as e:
            print(f'[MarkEase] _wait_images_loaded failed: {e}')
            _log_error('wait_images_loaded_failed',
                       '_wait_images_loaded raised',
                       exception=e)

        # 平台实现：Windows CoreWebView2 / macOS WKWebView / Linux WebKit2
        # ★ 导出前把界面缩放归一到 100%，避免把当前 zoom 打进 PDF
        try:
            self._window.evaluate_js(
                'window.MKSetPdfZoom && window.MKSetPdfZoom(true)')
        except Exception as e:
            print(f'[MarkEase] reset zoom for PDF failed: {e}')
        try:
            result = platform.export_pdf(self._window, pdf_path)
            # 导出成功后把原始 Markdown 嵌进 PDF：再次导入时可无损还原格式
            if result and result.get('ok') and content:
                try:
                    from converters.pdf_importer import PdfImporter
                    PdfImporter.embed_markdown(pdf_path, content)
                except Exception as e:
                    print(f'[MarkEase] embed markdown into pdf failed: {e}')
        except Exception as e:
            _log_error('pdf_export_failed', 'platform.export_pdf raised',
                       exception=e)
            return {'ok': False, 'error': str(e)}
        finally:
            try:
                self._window.evaluate_js(
                    'window.MKSetPdfZoom && window.MKSetPdfZoom(false)')
            except Exception:
                pass

        if not (result or {}).get('ok'):
            return {'ok': False,
                    'error': (result or {}).get('error', '导出 PDF 失败')}

        if not os.path.exists(pdf_path):
            return {'ok': False, 'error': '未生成 PDF 文件'}

        try:
            doc_dir = ''
            if self._current_file:
                doc_dir = os.path.dirname(os.path.abspath(self._current_file))
            md_to_embed = _absolutize_md(content or '', doc_dir)
        except Exception:
            md_to_embed = content or ''

        embed_ok = embed_markdown_into_pdf(pdf_path, md_to_embed)

        size = os.path.getsize(pdf_path)
        pages = 0
        try:
            import pymupdf
            doc = pymupdf.open(pdf_path)
            try:
                pages = doc.page_count
            finally:
                doc.close()
        except Exception:
            pass
        return {
            'ok': True,
            'path': pdf_path,
            'size': size,
            'pages': pages,
            'embedded': embed_ok,
        }

    def export_pdf(self, content: str):
        if self._window is None:
            return {'ok': False, 'error': '窗口未就绪'}
        if not platform.supports_pdf_export():
            return {'ok': False, 'error': '当前系统缺少 PDF 导出组件'}

        default_name = self._default_export_name('.pdf', content)

        result = self._window.create_file_dialog(
            _SAVE_DIALOG,
            save_filename=default_name,
            file_types=(
                self._get_translation('file_filter_pdf', 'PDF 文件 (*.pdf)'),
            )
        )
        if not result:
            return {'ok': False, 'cancelled': True}

        pdf_path = result if isinstance(result, str) else result[0]
        if not pdf_path.lower().endswith('.pdf'):
            pdf_path += '.pdf'

        return self._export_pdf_to_path(content, pdf_path)

    # ============================================================
    #  HTML 导入 / 导出
    # ============================================================

    def export_html(self, payload):
        try:
            html = (payload or {}).get('html') or ''
            markdown = (payload or {}).get('markdown') or ''
            title = ((payload or {}).get('title') or
                     self._get_translation('export_dialog_title',
                                           'MarkEase 导出'))
            doc_dir = (payload or {}).get('doc_dir') or ''

            if not html:
                return {'ok': False, 'error': '无内容可导出'}

            default_name = self._default_export_name('.html', markdown)

            result = self._window.create_file_dialog(
                _SAVE_DIALOG,
                save_filename=default_name,
                file_types=(
                    self._get_translation('file_filter_html_open',
                                          'HTML 文件 (*.html;*.htm)'),
                    self._get_translation('file_filter_all', '所有文件 (*.*)')
                )
            )
            if not result:
                return {'ok': False, 'cancelled': True}

            if isinstance(result, (list, tuple)):
                out_path = result[0] if result else ''
            else:
                out_path = result
            if not out_path:
                return {'ok': False, 'cancelled': True}

            if not out_path.lower().endswith(('.html', '.htm')):
                out_path += '.html'

            app_root = getattr(self, '_app_root', '') or ''
            if not app_root:
                app_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

            r = _export_html_impl(
                content_html=html,
                markdown_text=markdown,
                output_path=out_path,
                title=title,
                doc_dir=doc_dir,
                app_root=app_root,
            )
            return r
        except Exception as e:
            _log_error('export_html_failed', 'export_html raised',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    def import_html_dialog(self):
        try:
            result = self._window.create_file_dialog(
                _OPEN_DIALOG,
                allow_multiple=False,
                file_types=(
                    self._get_translation('file_filter_html_open',
                                          'HTML 文件 (*.html;*.htm)'),
                    self._get_translation('file_filter_all', '所有文件 (*.*)')
                )
            )
            if not result:
                return {'ok': False, 'cancelled': True}

            if isinstance(result, (list, tuple)):
                path = result[0] if result else ''
            else:
                path = result
            if not path:
                return {'ok': False, 'cancelled': True}

            r = _import_html_impl(path)
            return r
        except Exception as e:
            _log_error('import_html_dialog_failed',
                       'import_html_dialog raised',
                       exception=e)
            return {'ok': False, 'error': str(e)}

    # ★ 新增：第三方 HTML 转换后落盘 data URL 图片
    def finalize_imported_html(self, doc_dir, markdown_content):
        """
        第三方 HTML 转换完成后，把 data URL 图片落盘到 <doc_dir>/assets/，
        MD 中改为相对路径。

        doc_dir 为空 → 不落盘，原样返回。
        """
        if not doc_dir or not markdown_content:
            return {'ok': True, 'content': markdown_content, 'migrated_images': 0}
        try:
            new_content, migrated, _ = self._migrate_images_to_doc_dir(
                markdown_content, doc_dir)
            return {
                'ok': True,
                'content': new_content,
                'migrated_images': migrated,
            }
        except Exception as e:
            _log_error('finalize_imported_html_failed',
                       'finalize_imported_html raised',
                       exception=e)
            return {'ok': False, 'error': str(e), 'content': markdown_content}

    def import_dropped_pdf(self, path):
        try:
            if not path or not os.path.isfile(path):
                return {'ok': False, 'error': '文件不存在'}
            r = self._import_pdf_by_path(path)
            if not r or not r.get('ok'):
                return r or {'ok': False, 'error': 'PDF 解析失败'}
            r['source_pdf'] = path
            r['path'] = ''
            r['imported'] = True
            return r
        except Exception as e:
            _log_error('import_dropped_pdf_failed',
                       'import_dropped_pdf raised',
                       exception=e, path=str(path))
            return {'ok': False, 'error': str(e)}

    def import_dropped_pdf_bytes(self, filename, data_base64):
        import base64 as _b64

        if not data_base64:
            return {'ok': False, 'error': '空数据'}

        from converters.pdf_importer import PdfImporter
        if not PdfImporter.is_available():
            return {'ok': False, 'error': 'PyMuPDF 未安装，无法导入 PDF'}

        try:
            b64 = str(data_base64)
            if b64.startswith('data:'):
                comma = b64.find(',')
                if comma >= 0:
                    b64 = b64[comma + 1:]
            raw = _b64.b64decode(b64)
        except Exception as e:
            return {'ok': False, 'error': f'base64 解码失败: {e}'}

        if not raw:
            return {'ok': False, 'error': '解码后数据为空'}
        if len(raw) > MAX_DROP_PDF_SIZE:
            return {'ok': False,
                    'error': f'PDF 超过 {MAX_DROP_PDF_SIZE // 1024 // 1024}MB'}
        if not raw.startswith(b'%PDF-'):
            return {'ok': False, 'error': '文件不是有效的 PDF'}

        tmp_dir = None
        try:
            tmp_dir = tempfile.mkdtemp(prefix='markease_pdf_')
            tmp_pdf = os.path.join(tmp_dir, 'drop.pdf')
            with open(tmp_pdf, 'wb') as f:
                f.write(raw)

            try:
                markdown_text = PdfImporter.convert(
                    tmp_pdf,
                    image_placeholder=self._get_translation(
                        'pdf_image_placeholder', '[图片]'),
                    extract_images=False,
                    image_data_url_mode=True,
                    max_image_bytes=500 * 1024,
                    max_total_bytes=20 * 1024 * 1024,
                )
            except Exception as e:
                import traceback
                traceback.print_exc()
                _log_error('import_dropped_pdf_bytes_parse_failed',
                           'PDF parse failed',
                           exception=e, filename=str(filename))
                return {'ok': False, 'error': f'PDF 解析失败: {e}'}

            if not markdown_text.strip():
                return {'ok': False, 'error': 'PDF 无可提取文本'}

            self._current_file = ''
            self._current_content = markdown_text
            return {
                'ok': True,
                'path': '',
                'content': markdown_text,
                'source_pdf': filename or 'dropped.pdf',
                'doc_dir': '',
                'imported': True,
                'from_bytes': True,
            }
        except Exception as e:
            return {'ok': False, 'error': str(e)}
        finally:
            if tmp_dir:
                try:
                    shutil.rmtree(tmp_dir, ignore_errors=True)
                except Exception:
                    pass

    # ★ 本轮新增：从 HTML 视觉层恢复 Markdown 里缺失的本地图片
    def recover_missing_images(self, doc_dir, markdown_content, html_text):
        """
        拖拽无路径的 HTML 场景：
        前端拿到 HTML 文本后，调用此方法恢复 Markdown 里缺失的本地图片。

        参数：
            doc_dir            原始文档目录（HTML meta 里读取）
            markdown_content   Markdown 内容
            html_text          完整的 HTML 文本

        返回：
            {'ok': True, 'content': new_md, 'recovered': N}
        """
        try:
            from converters.html_importer import recover_images_in_markdown
            new_content, recovered = recover_images_in_markdown(
                markdown_content or '',
                doc_dir or '',
                html_text or '',
            )
            return {
                'ok': True,
                'content': new_content,
                'recovered': recovered,
            }
        except Exception as e:
            import traceback
            traceback.print_exc()
            _log_error('recover_missing_images_failed',
                       'recover_missing_images raised',
                       exception=e)
            return {
                'ok': False,
                'error': str(e),
                'content': markdown_content,
                'recovered': 0,
            }

    def import_dropped_html(self, path):
        try:
            if not path or not os.path.isfile(path):
                return {'ok': False, 'error': '文件不存在'}
            r = _import_html_impl(path)
            if not r or not r.get('ok'):
                return r or {'ok': False, 'error': 'HTML 解析失败'}
            r['path'] = ''
            r['imported'] = True
            return r
        except Exception as e:
            _log_error('import_dropped_html_failed',
                       'import_dropped_html raised',
                       exception=e, path=str(path))
            return {'ok': False, 'error': str(e)}

    # ---------- 设置 / 主题 / 语言 ----------
    def get_settings(self):
        return self._settings.get_all()

    def fit_about_window(self, width, height):
        """按内容尺寸调整关于窗口，并限制在屏幕可用区域内、重新居中。"""
        try:
            win = self._about_window
            if win is None:
                return {'ok': False, 'error': 'no about window'}
            import tkinter  # 仅用于取屏幕工作区，失败则退回固定上限
        except Exception:
            pass
        try:
            max_w, max_h = 1400, 1000
            try:
                import ctypes
                user32 = ctypes.windll.user32
                max_w = int(user32.GetSystemMetrics(0) * 0.9)
                max_h = int(user32.GetSystemMetrics(1) * 0.85)
            except Exception:
                pass
            w = max(420, min(int(width) + 8, max_w))
            h = max(360, min(int(height) + 8, max_h))
            try:
                win.resize(w, h)
            except Exception:
                pass
            try:
                pos = platform.child_window_position(self._window, w, h)
                if pos:
                    win.move(pos[0], pos[1])
            except Exception:
                pass
            return {'ok': True, 'w': w, 'h': h}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def get_sync_diagnostic(self):
        """给「关于 → 调试」用：返回主窗口的同步诊断文本。"""
        try:
            text = self._window.evaluate_js('window._mkSyncDiagnose ? window._mkSyncDiagnose() : "no diagnose"')
            return {'ok': True, 'text': str(text)}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def set_zoom(self, pct):
        """平台原生缩放，避免 CSS zoom 在 WKWebView 下破坏滚动高度。"""
        try:
            factor = max(0.1, min(4.0, float(pct) / 100.0))
            ok = platform.set_zoom(self._window, factor)
            return {'ok': bool(ok), 'factor': factor}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def set_setting(self, key, value):
        self._settings.set(key, value)
        return True

    def fetch_url_title(self, url):
        if not url:
            return {'ok': False, 'error': 'URL 为空'}
        try:
            import urllib.request
            normalized = url.strip()
            if not re.match(r'^[a-z]+://', normalized, re.IGNORECASE):
                normalized = 'https://' + normalized

            req = urllib.request.Request(
                normalized,
                headers={
                    'User-Agent': (
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                        'AppleWebKit/537.36 (KHTML, like Gecko) '
                        'Chrome/120.0.0.0 Safari/537.36'
                    ),
                    'Accept': 'text/html,application/xhtml+xml',
                    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                },
            )
            with net_utils.urlopen(req, timeout=10) as resp:
                raw = resp.read(200 * 1024)
                charset = resp.headers.get_content_charset() or 'utf-8'
                try:
                    html = raw.decode(charset, errors='ignore')
                except Exception:
                    html = raw.decode('utf-8', errors='ignore')

            m = re.search(
                r'<title[^>]*>([\s\S]*?)</title>',
                html, re.IGNORECASE)
            if not m:
                return {'ok': False, 'error': '页面中未找到标题'}
            title = m.group(1)
            title = re.sub(r'\s+', ' ', title).strip()
            title = (title
                     .replace('&amp;', '&')
                     .replace('&lt;', '<')
                     .replace('&gt;', '>')
                     .replace('&quot;', '"')
                     .replace('&#39;', "'")
                     .replace('&nbsp;', ' '))
            if not title:
                return {'ok': False, 'error': '标题为空'}
            return {'ok': True, 'title': title}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def fetch_favicon_url(self, url):
        if not url:
            return {'ok': False, 'error': 'URL 为空'}
        try:
            import urllib.request
            from urllib.parse import urljoin, urlparse

            normalized = url.strip()
            if not re.match(r'^[a-z]+://', normalized, re.IGNORECASE):
                normalized = 'https://' + normalized

            parsed = urlparse(normalized)
            if not parsed.scheme or not parsed.netloc:
                return {'ok': False, 'error': 'URL 格式无效'}

            base = f'{parsed.scheme}://{parsed.netloc}'
            default_favicon = base + '/favicon.ico'

            try:
                req = urllib.request.Request(
                    normalized,
                    headers={
                        'User-Agent': (
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                            'AppleWebKit/537.36 (KHTML, like Gecko) '
                            'Chrome/120.0.0.0 Safari/537.36'
                        ),
                        'Accept': 'text/html,application/xhtml+xml',
                        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                    },
                )
                with net_utils.urlopen(req, timeout=8) as resp:
                    raw = resp.read(300 * 1024)
                    charset = resp.headers.get_content_charset() or 'utf-8'
                    try:
                        html = raw.decode(charset, errors='ignore')
                    except Exception:
                        html = raw.decode('utf-8', errors='ignore')

                link_re = re.compile(r'<link\b[^>]*?>', re.IGNORECASE)
                href_re = re.compile(r'\bhref\s*=\s*["\']([^"\']+)["\']', re.IGNORECASE)
                rel_re = re.compile(r'\brel\s*=\s*["\']([^"\']*)["\']', re.IGNORECASE)

                candidates = []
                for m in link_re.finditer(html):
                    tag = m.group(0)
                    rm = rel_re.search(tag)
                    if not rm:
                        continue
                    rel = rm.group(1).lower()
                    if ('icon' in rel) or ('apple-touch' in rel):
                        hm = href_re.search(tag)
                        if hm:
                            candidates.append(hm.group(1))

                for cand in candidates:
                    if cand.startswith(('http://', 'https://')):
                        return {'ok': True, 'url': cand, 'source': 'html-absolute'}
                for cand in candidates:
                    abs_url = urljoin(normalized, cand)
                    if abs_url.startswith(('http://', 'https://')):
                        return {'ok': True, 'url': abs_url, 'source': 'html-relative'}
            except Exception:
                pass

            return {'ok': True, 'url': default_favicon, 'source': 'default'}
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    def get_theme(self):
        return self._settings.get('theme', 'system')

    def set_theme(self, theme):
        self._settings.set('theme', theme)
        return True


# ============================================================
#  ★ v2.2.0：所有公开 API 的返回值自动做一次用户可见错误本地化
# ============================================================
def _localized_api_method(fn):
    @functools.wraps(fn)
    def wrapper(self, *args, **kwargs):
        return self._localize_result(fn(self, *args, **kwargs))
    return wrapper


for _api_name, _api_attr in list(Api.__dict__.items()):
    if _api_name.startswith('_') or not callable(_api_attr):
        continue
    setattr(Api, _api_name, _localized_api_method(_api_attr))
