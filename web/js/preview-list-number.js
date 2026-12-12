// ============================================================
//  MarkEase 预览区有序列表序号菜单（v2.2.2）
//
//  在预览中双击有序列表项进入编辑后，列表项左侧显示 ⚡；
//  菜单里的“自动编号 / 手动编号”与编辑区共用同一份状态
//  （list-autonumber.js 的 StateField），保证两个窗口模式一致。
// ============================================================

const BUTTON_SIZE = 24;

function T(key, fallback) {
    try {
        if (window.I18N && typeof window.I18N.t === 'function') {
            return window.I18N.t(key);
        }
    } catch (e) { /* ignore */ }
    return fallback || key;
}

export function createPreviewListNumber(deps) {
    const getActiveEl = deps.getActiveEl;
    const getGroupAt = deps.getGroupAt;
    const getGroupAtLine = deps.getGroupAtLine;
    const getMode = deps.getMode;
    const setManual = deps.setManual;
    const restoreAuto = deps.restoreAuto;
    const commitEdit = deps.commitEdit;
    const getPreviewEl = deps.getPreviewEl;

    let button = null;
    let menuEl = null;
    let menuCleanup = null;
    let group = null;

    function ensureButton() {
        if (button && button.parentNode) return button;
        button = document.createElement('button');
        button.type = 'button';
        button.className =
            'cm-list-auto-float cm-list-number-float preview-list-number-float';
        button.textContent = '⚡';
        button.title = T('list_number_button', '有序列表编号');
        button.setAttribute('aria-label',
            T('list_number_button', '有序列表编号'));
        button.style.display = 'none';
        button.addEventListener('mousedown', function (e) {
            e.preventDefault();
            e.stopPropagation();
        });
        button.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            openMenu();
        });
        document.body.appendChild(button);
        return button;
    }

    function closeMenu() {
        if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
        menuEl = null;
        if (menuCleanup) {
            menuCleanup();
            menuCleanup = null;
        }
    }

    function hide() {
        group = null;
        if (button) button.style.display = 'none';
        closeMenu();
    }

    function activeListGroup() {
        const el = getActiveEl && getActiveEl();
        if (!el || !el.tagName) return null;
        const tag = el.tagName.toLowerCase();
        if (tag !== 'li') return null;
        const parent = el.parentElement;
        if (!parent || parent.tagName.toLowerCase() !== 'ol') return null;
        const start = parseInt(el.getAttribute('data-md-start'), 10);
        if (!Number.isFinite(start)) return null;
        const g = getGroupAt && getGroupAt(start);
        return g ? { el: el, group: g } : null;
    }

    function refresh() {
        const info = activeListGroup();
        if (!info) {
            hide();
            return;
        }
        group = info.group;
        ensureButton();

        const rect = info.el.getBoundingClientRect();
        const previewEl = getPreviewEl && getPreviewEl();
        const previewRect = previewEl ? previewEl.getBoundingClientRect()
            : { left: 0, right: window.innerWidth };
        if (rect.height <= 0 ||
            rect.bottom < previewRect.top ||
            rect.top > previewRect.bottom) {
            hide();
            return;
        }

        let left = rect.left - BUTTON_SIZE - 2;
        if (left < previewRect.left + 2) left = previewRect.left + 2;
        const maxLeft = window.innerWidth - BUTTON_SIZE - 4;
        if (left > maxLeft) left = maxLeft;
        const top = rect.top + 1;

        button.style.display = 'flex';
        button.style.left = Math.round(left) + 'px';
        button.style.top = Math.round(Math.max(2, top)) + 'px';
    }

    function menuButton(text, active, onClick) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'list-auto-menu-item' + (active ? ' is-active' : '');
        btn.textContent = text;
        btn.addEventListener('mousedown', function (e) {
            e.preventDefault();
            e.stopPropagation();
        });
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            onClick();
        });
        return btn;
    }

    function applyMode(mode) {
        const lineNo = group && group.first ? group.first.lineNo : null;
        closeMenu();
        // 先提交预览里正在编辑的内容，避免接下来重排时丢掉刚输入的文字
        if (commitEdit) commitEdit();
        hide();
        if (lineNo == null) return;
        const g = getGroupAtLine && getGroupAtLine(lineNo);
        if (!g) return;
        if (mode === 'auto') {
            if (restoreAuto) restoreAuto(g);
        } else if (setManual) {
            setManual(g, true);
        }
    }

    function openMenu() {
        if (!group) {
            refresh();
            if (!group) return;
        }        closeMenu();
        const mode = getMode ? getMode(group) : 'auto';

        const menu = document.createElement('div');
        menu.className = 'list-auto-menu';
        menu.setAttribute('role', 'menu');

        const title = document.createElement('div');
        title.className = 'list-auto-menu-title';
        title.textContent = T('list_number_title', '有序列表编号');
        menu.appendChild(title);

        menu.appendChild(menuButton(T('list_number_auto', '自动编号'),
            mode === 'auto', function () { applyMode('auto'); }));
        menu.appendChild(menuButton(T('list_number_manual', '手动编号'),
            mode === 'manual', function () { applyMode('manual'); }));

        document.body.appendChild(menu);
        menuEl = menu;
        menu.addEventListener('mousedown', function (e) {
            // 保持列表项的编辑焦点，否则会提前触发 blur → 退出编辑
            e.preventDefault();
            e.stopPropagation();
        }, true);

        const rect = button.getBoundingClientRect();
        const mw = menu.offsetWidth;
        const mh = menu.offsetHeight;
        let left = rect.right + 8;
        let top = rect.top - 4;
        if (left + mw > window.innerWidth - 8) left = rect.left - mw - 8;
        if (top + mh > window.innerHeight - 8) {
            top = window.innerHeight - mh - 8;
        }
        if (top < 8) top = 8;
        menu.style.left = Math.max(8, left) + 'px';
        menu.style.top = top + 'px';

        const onDocDown = function (e) {
            if (menuEl && !menuEl.contains(e.target)) closeMenu();
        };
        const onKey = function (e) {
            if (e.key === 'Escape') closeMenu();
        };
        document.addEventListener('mousedown', onDocDown, true);
        document.addEventListener('keydown', onKey, true);
        menuCleanup = function () {
            document.removeEventListener('mousedown', onDocDown, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }

    // 预览区滚动 / 窗口缩放时重新定位（菜单随之关闭，避免错位）
    let raf = 0;
    function onViewportChange() {
        if (menuEl) closeMenu();
        if (!button || button.style.display === 'none') return;
        if (raf) return;
        raf = requestAnimationFrame(function () {
            raf = 0;
            refresh();
        });
    }
    const previewEl = getPreviewEl && getPreviewEl();
    if (previewEl && previewEl.parentElement) {
        previewEl.parentElement.addEventListener('scroll', onViewportChange,
            { passive: true });
    }
    window.addEventListener('resize', onViewportChange);

    return {
        refresh: refresh,
        hide: hide,
    };
}
