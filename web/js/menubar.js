// MarkEase 菜单栏逻辑（阶段 14 修订 2：支持二级子菜单 + i18n）
//   ★ v2.1.2：日志菜单（data-action="logs"）由 app.js 注册处理函数，
//             本模块只负责通用分发，无需特判。
//   ★ v2.1.3：所有菜单项 mousedown 加 preventDefault，防止抢夺焦点
//             （修复预览编辑态 / 编辑器内点击菜单导致 selection 丢失）
(function () {
    'use strict';

    let handlers = {};
    let activeMenuEl = null;
    let initialized = false;

    function initMenubar(actionHandlers) {
        if (initialized) return;
        initialized = true;

        handlers = actionHandlers || {};
        const menubar = document.getElementById('menubar');
        if (!menubar) {
            console.warn('[menubar] #menubar not found');
            return;
        }

        // ★ v2.1.3：顶级菜单项 —— mousedown preventDefault 阻止焦点抢走
        menubar.querySelectorAll('.menu-item').forEach(item => {
            item.addEventListener('mousedown', (e) => {
                // 阻止焦点从 CodeMirror / contenteditable 迁移
                e.preventDefault();
            });
            item.addEventListener('mouseenter', () => {
                if (activeMenuEl && activeMenuEl !== item) {
                    openMenu(item);
                }
            });
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                if (item.classList.contains('open')) {
                    closeMenu();
                } else {
                    openMenu(item);
                }
            });
        });

        // ★ v2.1.3：所有可点击的动作项 —— 同样 preventDefault
        menubar.querySelectorAll('.menu-entry[data-action]').forEach(entry => {
            entry.addEventListener('mousedown', (e) => {
                e.preventDefault();
            });
            entry.addEventListener('click', (e) => {
                e.stopPropagation();
                if (entry.classList.contains('disabled')) return;
                const action = entry.getAttribute('data-action');
                closeMenu();
                if (action && typeof handlers[action] === 'function') {
                    try {
                        handlers[action]();
                    } catch (err) {
                        // ★ v2.1.2：改为 warn，避免污染 console.error 面板
                        console.warn('[menubar] action failed:', action, err);
                    }
                }
            });
        });

        // ★ v2.1.3：二级菜单父项 —— 同样 preventDefault
        menubar.querySelectorAll('.menu-entry.has-submenu').forEach(parent => {
            parent.addEventListener('mousedown', (e) => {
                e.preventDefault();
            });
            parent.addEventListener('mouseenter', () => {
                openSubmenu(parent);
            });
            parent.addEventListener('mouseleave', () => {
                // 延迟关闭，允许鼠标移动到子菜单上
                setTimeout(() => {
                    if (!parent.matches(':hover')) closeSubmenu(parent);
                }, 180);
            });
            parent.addEventListener('click', (e) => {
                e.stopPropagation();
                if (parent.classList.contains('submenu-open')) {
                    closeSubmenu(parent);
                } else {
                    openSubmenu(parent);
                }
            });
        });

        document.addEventListener('click', (e) => {
            if (!menubar.contains(e.target)) closeMenu();
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeMenu();
        });

        refreshI18n();
    }

    function openSubmenu(parent) {
        const menubar = document.getElementById('menubar');
        if (!menubar) return;
        menubar.querySelectorAll('.menu-entry.has-submenu.submenu-open').forEach(el => {
            if (el !== parent) el.classList.remove('submenu-open');
        });
        parent.classList.add('submenu-open');
    }

    function closeSubmenu(parent) {
        parent.classList.remove('submenu-open');
    }

    function closeAllSubmenus() {
        const menubar = document.getElementById('menubar');
        if (!menubar) return;
        menubar.querySelectorAll('.menu-entry.has-submenu.submenu-open').forEach(el => {
            el.classList.remove('submenu-open');
        });
    }

    // ---------- i18n 刷新 ----------
    function refreshI18n() {
        if (!window.I18N) return;
        const menubar = document.getElementById('menubar');
        if (menubar && typeof window.I18N.applyToDOM === 'function') {
            window.I18N.applyToDOM(menubar);
        }
        updateLanguageChecks();
    }

    function getCurrentLangChoice() {
        try {
            const raw = localStorage.getItem('markease_language');
            if (raw) return raw;
        } catch (e) { /* ignore */ }
        // private_mode 下 localStorage 重启即空，回退到应用当前选择
        if (window.__mkLangChoice) return window.__mkLangChoice;
        return 'system';
    }

    function updateLanguageChecks() {
        const choice = getCurrentLangChoice();
        document.querySelectorAll('.menu-entry[data-action^="lang_"]')
            .forEach(el => el.classList.remove('checked'));

        const key = (choice === 'system' || !choice)
            ? 'lang_system'
            : ('lang_' + choice);
        const target = document.querySelector(
            '.menu-entry[data-action="' + key + '"]');
        if (target) target.classList.add('checked');
    }

    function openMenu(item) {
        if (activeMenuEl === item) return;
        if (activeMenuEl) {
            activeMenuEl.classList.remove('open', 'active');
        }
        closeAllSubmenus();
        item.classList.add('open', 'active');
        activeMenuEl = item;
    }

    function closeMenu() {
        if (activeMenuEl) {
            activeMenuEl.classList.remove('open', 'active');
            activeMenuEl = null;
        }
        closeAllSubmenus();
    }

    function setMenuChecked(action, checked) {
        document.querySelectorAll(
            '.menu-entry[data-action="' + action + '"]'
        ).forEach(el => {
            el.classList.toggle('checked', !!checked);
        });
    }

    function setMenuEnabled(action, enabled) {
        document.querySelectorAll(
            '.menu-entry[data-action="' + action + '"]'
        ).forEach(el => {
            el.classList.toggle('disabled', !enabled);
        });
    }

    function runAction(action) {
        const fn = handlers[action];
        if (typeof fn !== 'function') {
            console.warn('[menubar] unknown action:', action);
            return false;
        }
        try {
            fn();
            return true;
        } catch (err) {
            console.warn('[menubar] action failed:', action, err);
            return false;
        }
    }

    window.MenuBar = {
        init: initMenubar,
        run: runAction,
        setChecked: setMenuChecked,
        setEnabled: setMenuEnabled,
        closeAll: closeMenu,
        refreshI18n: refreshI18n,
    };
})();