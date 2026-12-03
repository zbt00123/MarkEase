# -*- coding: utf-8 -*-
"""
图片选择弹窗后端（阶段 10 修订 5）
- 单方法 API：select_local_image(path, action='probe')
- action: 'probe' | 'replace' | 'keep_both' | 'cancel'
"""

import os
import re
import json
import shutil
import string
import tempfile
import mimetypes
import urllib.request
import urllib.error
from urllib.parse import urlparse, unquote


IMAGE_EXTS = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'}
MAX_IMAGE_SIZE = 20 * 1024 * 1024
USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MarkEase/2.0'


def _log(*args):
    try:
        print('[image_picker]', *args)
    except Exception:
        pass


def _list_drives():
    out = []
    for letter in string.ascii_uppercase:
        root = f'{letter}:\\'
        if os.path.exists(root):
            out.append({'name': f'{letter}:', 'path': root})
    return out


def _gtk_bookmarks():
    """读取「文件」管理器左侧收藏（GTK 书签）。

    格式：``file:///home/user/%E6%A1%8C%E9%9D%A2 桌面``，每行一个。
    """
    home = os.path.expanduser('~')
    cfg = os.environ.get('XDG_CONFIG_HOME') or os.path.join(home, '.config')
    out = []
    for rel in ('gtk-3.0/bookmarks', 'gtk-4.0/bookmarks'):
        path = os.path.join(cfg, rel)
        try:
            with open(path, 'r', encoding='utf-8', errors='replace') as f:
                lines = f.read().splitlines()
        except Exception:
            continue
        for line in lines:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            parts = line.split(None, 1)
            uri = parts[0]
            label = parts[1].strip() if len(parts) > 1 else ''
            if not uri.startswith('file://'):
                continue
            try:
                target = unquote(uri[len('file://'):])
            except Exception:
                continue
            if not os.path.isdir(target):
                continue
            name = label or os.path.basename(target.rstrip('/')) or target
            out.append({'name': name, 'path': target})
    return out


def _xdg_user_dirs():
    """读取 ~/.config/user-dirs.dirs（跟随系统语言，中文系统下是“桌面/下载”）。"""
    home = os.path.expanduser('~')
    cfg = os.environ.get('XDG_CONFIG_HOME') or os.path.join(home, '.config')
    path = os.path.join(cfg, 'user-dirs.dirs')
    result = {}
    try:
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            lines = f.read().splitlines()
    except Exception:
        return result
    for line in lines:
        line = line.strip()
        if not line.startswith('XDG_') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        value = value.strip().strip('"').replace('$HOME', home)
        if value and os.path.isdir(value):
            result[key.strip()] = value
    return result


def _list_shortcuts():
    home = os.path.expanduser('~')
    out = []
    seen = set()

    def add(name, path):
        if not path or not os.path.isdir(path):
            return
        real = os.path.realpath(path)
        if real in seen:
            return
        seen.add(real)
        out.append({'name': name, 'path': path})

    # 1) 文件管理器书签 —— 与 Ubuntu「文件」左侧收藏保持一致
    for item in _gtk_bookmarks():
        add(item['name'], item['path'])

    # 2) XDG 用户目录（系统语言为中文时路径就是 桌面/下载/图片…）
    labels = (
        ('XDG_DESKTOP_DIR', '桌面'),
        ('XDG_DOWNLOAD_DIR', '下载'),
        ('XDG_PICTURES_DIR', '图片'),
        ('XDG_DOCUMENTS_DIR', '文档'),
        ('XDG_VIDEOS_DIR', '视频'),
        ('XDG_MUSIC_DIR', '音乐'),
        ('XDG_PUBLICSHARE_DIR', '公开'),
        ('XDG_TEMPLATES_DIR', '模板'),
    )
    dirs = _xdg_user_dirs()
    for key, label in labels:
        if key in dirs:
            add(label, dirs[key])

    # 3) 兜底：常见英文目录
    for name, sub in (('桌面', 'Desktop'), ('下载', 'Downloads'),
                      ('图片', 'Pictures'), ('文档', 'Documents'),
                      ('视频', 'Videos'), ('音乐', 'Music')):
        add(name, os.path.join(home, sub))

    onedrive = os.environ.get('OneDrive')
    if onedrive:
        add('OneDrive', onedrive)
    return out


class ImagePickerApi:
    def __init__(self, web_dir, doc_path='', main_api=None):
        self._window = None
        self._web_dir = web_dir
        self._doc_path = doc_path or ''
        self._main_api = main_api
        _log('初始化，文档路径:', self._doc_path or '(未保存)')

    def set_window(self, window):
        self._window = window

    # ---------- 多语言 ----------
    def _t(self, key, fallback):
        try:
            if self._main_api is not None:
                return self._main_api._get_translation(key, fallback)
        except Exception:
            pass
        return fallback

    # ---------- 窗口 ----------
    def close_window(self):
        if self._window is not None:
            try:
                self._window.destroy()
            except Exception:
                pass
        return {'ok': True}

    # ---------- 主题 / asset ----------
    def get_settings(self):
        if self._main_api is not None and hasattr(self._main_api, '_settings'):
            return self._main_api._settings.get_all()
        return {'theme': 'system', 'language': 'system'}

    def _get_asset_base(self):
        if self._main_api is not None and hasattr(self._main_api, '_asset_port'):
            return f'http://127.0.0.1:{self._main_api._asset_port}'
        return ''

    def _resolve_language(self):
        lang = ''
        try:
            main = self._main_api
            if main is not None and hasattr(main, '_settings'):
                lang = str(main._settings.get('language', 'system') or 'system')
                if lang == 'system' and hasattr(main, '_resolve_system_language'):
                    lang = main._resolve_system_language()
        except Exception:
            pass
        low = (lang or '').lower().replace('-', '_')
        if low.startswith(('zh_tw', 'zh_hk', 'zh_hant')):
            return 'zh_TW'
        if low.startswith('ja'):
            return 'ja_JP'
        if low.startswith('ko'):
            return 'ko_KR'
        if low.startswith('en'):
            return 'en_US'
        return 'zh_CN'

    def get_initial_state(self):
        return {
            'ok': True,
            'language': self._resolve_language(),
            'starting_folder': self._get_starting_folder(),
            'shortcuts': _list_shortcuts(),
            'drives': _list_drives(),
            'asset_base': self._get_asset_base(),
            'doc_saved': bool(self._doc_path),
        }

    def _get_starting_folder(self):
        if self._doc_path:
            d = os.path.dirname(os.path.abspath(self._doc_path))
            if os.path.isdir(d):
                return d
        home = os.path.expanduser('~')
        for name in ('Pictures', 'Desktop', 'Downloads', 'Documents'):
            p = os.path.join(home, name)
            if os.path.isdir(p):
                return p
        return home

    # ---------- 目录列表 ----------
    def list_directory(self, path):
        if not path:
            return {'ok': False, 'error': self._t('err_empty_path', '空路径')}
        try:
            path = os.path.normpath(os.path.abspath(path))
        except Exception as e:
            return {'ok': False, 'error': str(e)}
        if not os.path.isdir(path):
            return {'ok': False, 'error': self._t('err_dir_not_exist', '目录不存在')}

        folders, images, others = [], [], []
        try:
            with os.scandir(path) as it:
                for entry in it:
                    try:
                        if entry.name.startswith('.'):
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            folders.append({
                                'name': entry.name,
                                'path': os.path.join(path, entry.name),
                            })
                        elif entry.is_file(follow_symlinks=False):
                            ext = os.path.splitext(entry.name)[1].lower()
                            fp = os.path.join(path, entry.name)
                            try:
                                size = entry.stat().st_size
                            except Exception:
                                size = 0
                            info = {
                                'name': entry.name,
                                'path': fp,
                                'ext': ext,
                                'size': size,
                            }
                            if ext in IMAGE_EXTS:
                                images.append(info)
                            else:
                                others.append(info)
                    except Exception:
                        continue

            folders.sort(key=lambda x: x['name'].lower())
            images.sort(key=lambda x: x['name'].lower())
            others.sort(key=lambda x: x['name'].lower())

            parent = os.path.dirname(path)
            if parent == path:
                parent = None

            return {
                'ok': True,
                'path': path,
                'parent': parent,
                'folders': folders,
                'images': images,
                'others': others,
            }
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- 本地图片：统一入口 ----------
    def select_local_image(self, path, action='probe', title=''):
        """
        action:
            'probe'     —— 默认。检查冲突；无冲突直接确认；有冲突返回冲突信息
            'replace'   —— 覆盖同名
            'keep_both' —— 保留两者
            'cancel'    —— 取消
        """
        _log(f'select_local_image: path={path!r}, action={action!r}')

        if not path or not os.path.isfile(path):
            return {'ok': False, 'error': self._t('err_file_not_found', '文件不存在')}
        ext = os.path.splitext(path)[1].lower()
        if ext not in IMAGE_EXTS:
            return {'ok': False, 'error': self._t(
                'err_unsupported_image_format', '不是支持的图片格式')}

        if action not in ('probe', 'replace', 'keep_both', 'cancel'):
            action = 'probe'

        if action == 'cancel':
            return {'ok': False, 'cancelled': True}

        # 文档未保存：直接返回绝对路径（probe 场景）
        if not self._doc_path:
            md_path = os.path.abspath(path).replace('\\', '/')
            alt = os.path.splitext(os.path.basename(path))[0]
            return self._confirm_pick(md_path, alt, unsaved=True, title=title)

        doc_dir = os.path.dirname(os.path.abspath(self._doc_path))
        assets_dir = os.path.join(doc_dir, 'assets')
        os.makedirs(assets_dir, exist_ok=True)

        name = os.path.basename(path).replace(' ', '_')
        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name).strip().strip('.') or 'image'
        base, ext_norm = os.path.splitext(name)
        if ext_norm.lower() not in IMAGE_EXTS:
            ext_norm = '.png'
        target = os.path.join(assets_dir, base + ext_norm)

        _log('target 目标路径:', target, '存在:', os.path.exists(target))

        exists = os.path.exists(target)

        # 同文件：直接确认
        if exists:
            try:
                if os.path.samefile(path, target):
                    md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
                    alt = os.path.splitext(os.path.basename(path))[0]
                    return self._confirm_pick(md_path, alt, unsaved=False, title=title)
            except Exception:
                pass

        # probe：无冲突则复制；有冲突返回信息
        if action == 'probe':
            if not exists:
                try:
                    shutil.copy2(path, target)
                except Exception as e:
                    return {'ok': False, 'error': str(e)}
                md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
                alt = os.path.splitext(os.path.basename(path))[0]
                return self._confirm_pick(md_path, alt, unsaved=False, title=title)

            # 冲突
            try:
                src_size = os.path.getsize(path)
                tgt_size = os.path.getsize(target)
            except Exception:
                src_size = tgt_size = 0
            _log('检测到冲突，返回 conflict=True')
            return {
                'ok': False,
                'conflict': True,
                'src_path': os.path.abspath(path),
                'src_name': os.path.basename(path),
                'src_size': src_size,
                'target_path': target,
                'target_name': os.path.basename(target),
                'target_size': tgt_size,
            }

        # replace / keep_both
        try:
            if action == 'replace':
                shutil.copy2(path, target)
                md_path = os.path.relpath(target, doc_dir).replace('\\', '/')
            else:  # keep_both
                counter = 1
                while True:
                    new_target = os.path.join(
                        assets_dir, f'{base}-{counter}{ext_norm}')
                    if not os.path.exists(new_target):
                        break
                    counter += 1
                shutil.copy2(path, new_target)
                md_path = os.path.relpath(new_target, doc_dir).replace('\\', '/')

            alt = os.path.splitext(os.path.basename(path))[0]
            return self._confirm_pick(md_path, alt, unsaved=False, title=title)
        except Exception as e:
            return {'ok': False, 'error': str(e)}

    # ---------- 网络图片 ----------
    def import_network_image(self, url, title=''):
        """网络图片：只做格式校验，然后直接把 URL 写进 Markdown。

        不下载、不落盘 —— 预览端先直连，失败再自动走服务器代理，
        这样既不会因为 SSL/防盗链失败，也不会把用户文档变成"半本地化"。
        """
        if not url or not isinstance(url, str):
            return {'ok': False, 'error': self._t('err_empty_url', '空 URL')}
        url = url.strip()
        parsed = urlparse(url)
        if parsed.scheme not in ('http', 'https'):
            return {'ok': False, 'error': self._t(
                'err_http_only', '仅支持 http/https 链接')}
        if not parsed.netloc:
            return {'ok': False, 'error': self._t(
                'err_url_no_host', 'URL 缺少主机名')}

        # alt 取 URL 最后一段文件名（去掉扩展名和查询参数）
        name = os.path.basename(parsed.path.rstrip('/'))
        name = unquote(name)
        alt = os.path.splitext(name)[0]
        alt = re.sub(r'[\[\]<>]', '', alt)[:80]

        title = (title or '').strip().replace('"', '').replace('\n', ' ')[:120]
        md_url = url
        if re.search(r'[\s()]', md_url):
            md_url = '<' + md_url + '>'
        md = '![%s](%s%s)' % (
            alt, md_url, (' "%s"' % title) if title else '')

        _log('import_network_image:', url, 'title=', title)
        return self._emit_md(md, unsaved=False, alt_text=alt)

    def _emit_md(self, md, unsaved=False, alt_text=''):
        """把拼好的 Markdown 交给主窗口。"""
        if self._main_api is not None and getattr(self._main_api, '_window', None) is not None:
            try:
                payload = json.dumps({'md': md, 'unsaved': bool(unsaved)},
                                     ensure_ascii=False)
                self._main_api._window.evaluate_js(
                    f'window.onImagePickerResult && window.onImagePickerResult({payload});'
                )
            except Exception as e:
                return {'ok': False, 'error': str(e)}
        self.close_window()
        return {'ok': True, 'unsaved': unsaved}

    # ---------- 结果回传 ----------
    def _confirm_pick(self, md_path, alt_text='', unsaved=False,
                      title=''):
        md_path = (md_path or '').strip()
        if not md_path:
            return {'ok': False, 'error': self._t('err_empty_path', '空路径')}

        src = md_path
        if re.search(r'[\s()<>]', src) and not src.startswith('<'):
            src = '<' + src + '>'
        title = (title or '').strip().replace('"', '').replace('\n', ' ')[:120]
        md = f'![{alt_text or ""}]({src}{(" \"%s\"" % title) if title else ""})'

        if self._main_api is not None and getattr(self._main_api, '_window', None) is not None:
            try:
                payload = json.dumps({'md': md, 'unsaved': bool(unsaved)},
                                     ensure_ascii=False)
                self._main_api._window.evaluate_js(
                    f'window.onImagePickerResult && window.onImagePickerResult({payload});'
                )
            except Exception as e:
                return {'ok': False, 'error': str(e)}

        self.close_window()
        return {'ok': True, 'unsaved': unsaved}