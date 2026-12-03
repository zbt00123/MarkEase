// ============================================================
//  MarkEase 最近打开菜单（v2.2.0）
//  文件 → 最近打开：最多 10 条，文件名 + 中间省略的目录。
// ============================================================
(function () {
    'use strict';

    let initialized = false;
    let opening = false;
    let parentEl = null;
    let submenuEl = null;
    let openRecent = null;

    function T(key, fallback) {
        try {
            if (window.I18N && typeof window.I18N.t === 'function') {
                const value = window.I18N.t(key);
                if (value && value !== key) return value;
            }
        } catch (e) { /* ignore */ }
        return fallback || key;
    }

    function shortenMiddle(text, maxChars) {
        const chars = Array.from(String(text || ''));
        const max = maxChars || 42;
        if (chars.length <= max) return chars.join('');
        const head = Math.ceil((max - 1) / 2);
        const tail = Math.floor((max - 1) / 2);
        return chars.slice(0, head).join('') + '…' +
            chars.slice(chars.length - tail).join('');
    }

    function entryEl(className, text) {
        const el = document.createElement('div');
        el.className = className;
        if (text != null) el.textContent = text;
        return el;
    }

    function render(items) {
        if (!submenuEl) return;
        submenuEl.innerHTML = '';
        const list = Array.isArray(items) ? items.slice(0, 10) : [];
        if (!list.length) {
            submenuEl.appendChild(entryEl(
                'menu-entry recent-empty disabled',
                T('recent_empty', '（空）')));
            return;
        }

        for (const item of list) {
            const entry = entryEl('menu-entry recent-file-entry');
            entry.setAttribute('data-recent-path', item.path || '');
            entry.setAttribute('title', item.path || '');

            const name = entryEl('recent-file-name', item.name || '');
            const dir = entryEl(
                'recent-file-dir',
                shortenMiddle(item.dir || '—', 42));
            entry.appendChild(name);
            entry.appendChild(dir);
            submenuEl.appendChild(entry);
        }

        submenuEl.appendChild(entryEl('menu-separator'));
        const clear = entryEl(
            'menu-entry recent-clear',
            T('recent_clear', '清除记录'));
        clear.setAttribute('data-recent-clear', '1');
        submenuEl.appendChild(clear);
    }

    async function refresh() {
        if (!submenuEl || !window.pywebview || !window.pywebview.api ||
            typeof window.pywebview.api.get_recent_files !== 'function') {
            render([]);
            return;
        }
        try {
            const result = await window.pywebview.api.get_recent_files();
            render(result && result.ok ? result.items : []);
        } catch (e) {
            console.warn('[recent] load failed', e);
            render([]);
        }
    }

    async function clearRecent() {
        try {
            if (window.pywebview && window.pywebview.api &&
                typeof window.pywebview.api.clear_recent_files === 'function') {
                await window.pywebview.api.clear_recent_files();
            }
        } catch (e) {
            console.warn('[recent] clear failed', e);
        }
        await refresh();
    }

    function init(options) {
        if (initialized) return;
        initialized = true;
        openRecent = options && options.openRecent;
        parentEl = document.getElementById('menu-recent-entry');
        submenuEl = document.getElementById('menu-recent-submenu');
        if (!parentEl || !submenuEl) return;

        parentEl.addEventListener('mouseenter', () => { refresh(); });
        parentEl.addEventListener('click', () => { refresh(); });

        submenuEl.addEventListener('mousedown', (e) => {
            if (e.target.closest('.menu-entry')) e.preventDefault();
        });
        submenuEl.addEventListener('click', async (e) => {
            e.stopPropagation();
            const clear = e.target.closest('[data-recent-clear]');
            if (clear) {
                e.preventDefault();
                await clearRecent();
                return;
            }
            const entry = e.target.closest('[data-recent-path]');
            if (!entry || opening) return;
            const path = entry.getAttribute('data-recent-path') || '';
            if (!path) return;
            e.preventDefault();
            if (window.MenuBar && window.MenuBar.closeAll) {
                window.MenuBar.closeAll();
            }
            opening = true;
            try {
                if (typeof openRecent === 'function') {
                    await openRecent(path);
                }
            } finally {
                opening = false;
                refresh();
            }
        });

        refresh();
    }

    window.RecentFiles = {
        init: init,
        refresh: refresh,
    };
})();
