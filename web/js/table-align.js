// ============================================================
//  MarkEase 表格列对齐（v2.2.0）
//  - 光标在表格单元格内时，在该单元格左侧的“|”上显示对齐按钮
//  - 菜单：默认 / 左对齐 / 居中 / 右对齐
//  - 与表格序号 ⚡ 同时出现时，对齐按钮放在下方，避免重叠
// ============================================================
import { ViewPlugin } from './vendor/view.mjs';
import {
    tableAtCursor,
    numberColumnAtCursor,
    rowCells,
    alignmentOf,
    buildAlignmentCell,
} from './table-model.js';

const BUTTON_SIZE = 24;
const ALIGN_ICON =
    '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" ' +
    'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
    'aria-hidden="true"><path d="M2 3h12M2 8h8M2 13h12"/></svg>';
const INSERT_ICON =
    '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" ' +
    'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
    'aria-hidden="true"><path d="M8 2v12M2 8h12"/></svg>';

function T(key, fallback) {
    try {
        if (window.I18N && typeof window.I18N.t === 'function') {
            return window.I18N.t(key);
        }
    } catch (e) { /* ignore */ }
    return fallback || key;
}

// ---------------- 菜单 ----------------
let menuEl = null;
let menuCleanup = null;

function closeMenu() {
    if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
    menuEl = null;
    if (menuCleanup) {
        menuCleanup();
        menuCleanup = null;
    }
}

function menuButton(text, active, onClick, disabled) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'list-auto-menu-item' +
        (active ? ' is-active' : '') + (disabled ? ' disabled' : '');
    btn.textContent = text;
    if (disabled) {
        btn.disabled = true;
        return btn;
    }
    btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        onClick();
    });
    return btn;
}

function openMenu(view, info, anchorEl) {
    closeMenu();

    const menu = document.createElement('div');
    menu.className = 'list-auto-menu';
    menu.setAttribute('role', 'menu');

    const title = document.createElement('div');
    title.className = 'list-auto-menu-title';
    title.textContent = T('table_align_title', '表格对齐');
    menu.appendChild(title);

    const options = [
        { key: 'default', label: T('table_align_default', '默认') },
        { key: 'left', label: T('table_align_left', '左对齐') },
        { key: 'center', label: T('table_align_center', '居中') },
        { key: 'right', label: T('table_align_right', '右对齐') },
    ];

    for (const opt of options) {
        menu.appendChild(menuButton(opt.label, info.align === opt.key, function () {
            applyAlignment(view, info.table, info.col, opt.key);
        }));
    }

    document.body.appendChild(menu);
    menuEl = menu;

    const rect = anchorEl.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = rect.right + 8;
    let top = rect.top - 4;
    if (left + mw > window.innerWidth - 8) left = rect.left - mw - 8;
    if (top + mh > window.innerHeight - 8) top = window.innerHeight - mh - 8;
    if (top < 8) top = 8;
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = top + 'px';

    const onDocDown = function (e) {
        if (menu && !menu.contains(e.target)) closeMenu();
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

function applyAlignment(view, table, col, align) {
    const doc = view.state.doc;
    const delimCells = rowCells(doc, table.delim);
    if (!delimCells || col >= delimCells.length) return;

    const cell = delimCells[col];
    const next = buildAlignmentCell(cell.text, align);
    if (next === cell.text) return;

    view.dispatch({
        changes: { from: cell.from, to: cell.to, insert: next },
    });
    view.focus();
}

function emptyRowLine(lineText, count) {
    const hasLead = /^\s*\|/.test(lineText);
    const hasTrail = /\|\s*$/.test(lineText);
    const cells = Array(count).fill('    ');
    return (hasLead ? '|' : '') + cells.join('|') +
        (hasTrail ? '|' : '');
}

function insertRowAt(view, side) {
    const info = tableAtCursor(view);
    if (!info || info.lineNo === info.table.header) return;
    const doc = view.state.doc;
    const line = doc.line(info.lineNo);
    const delim = rowCells(doc, info.table.delim);
    const count = delim ? delim.length : 0;
    if (!count) return;
    const row = emptyRowLine(line.text, count);
    const change = side === 'before'
        ? { from: line.from, to: line.from, insert: row + '\n' }
        : { from: line.to, to: line.to, insert: '\n' + row };
    view.dispatch({ changes: change });
    view.focus();
}

function insertColumnAt(view, side) {
    const info = tableAtCursor(view);
    if (!info) return;
    const doc = view.state.doc;
    const delim = rowCells(doc, info.table.delim);
    if (!delim || info.col >= delim.length) return;
    const changes = [];
    for (let ln = info.table.start; ln <= info.table.end; ln++) {
        const cells = rowCells(doc, ln);
        if (!cells || !cells.length) continue;
        const line = doc.line(ln);
        const hasLead = /^\s*\|/.test(line.text);
        const hasTrail = /\|\s*$/.test(line.text);
        const arr = cells.map(function (c) { return c.text; });
        const empty = (ln === info.table.delim) ? ' --- ' : '    ';
        const at = (side === 'before') ? info.col : info.col + 1;
        arr.splice(at, 0, empty);
        const next = (hasLead ? '|' : '') + arr.join('|') +
            (hasTrail ? '|' : '');
        if (next !== line.text) {
            changes.push({ from: line.from, to: line.to, insert: next });
        }
    }
    if (changes.length) view.dispatch({ changes: changes });
    view.focus();
}

function openInsertMenu(view, info, anchorEl) {
    closeMenu();
    const menu = document.createElement('div');
    menu.className = 'list-auto-menu';
    menu.setAttribute('role', 'menu');
    const title = document.createElement('div');
    title.className = 'list-auto-menu-title';
    title.textContent = T('table_insert_title', '插入行/列');
    menu.appendChild(title);
    const rowDisabled = info.lineNo === info.table.header;
    menu.appendChild(menuButton(T('table_insert_row_before', '在上一行前插入'),
        false, function () { insertRowAt(view, 'before'); }, rowDisabled));
    menu.appendChild(menuButton(T('table_insert_row_after', '在下一行后插入'),
        false, function () { insertRowAt(view, 'after'); }, rowDisabled));
    menu.appendChild(menuButton(T('table_insert_col_before', '在左侧插入列'),
        false, function () { insertColumnAt(view, 'before'); }));
    menu.appendChild(menuButton(T('table_insert_col_after', '在右侧插入列'),
        false, function () { insertColumnAt(view, 'after'); }));
    document.body.appendChild(menu);
    menuEl = menu;

    const rect = anchorEl.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = rect.right + 8;
    let top = rect.top - 4;
    if (left + mw > window.innerWidth - 8) left = rect.left - mw - 8;
    if (top + mh > window.innerHeight - 8) top = window.innerHeight - mh - 8;
    if (top < 8) top = 8;
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = top + 'px';

    const onDocDown = function (e) {
        if (menu && !menu.contains(e.target)) closeMenu();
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

// ---------------- 浮层按钮 ----------------
class TableAlignPlugin {
    constructor(view) {
        this.view = view;
        this.timer = 0;
        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.className = 'cm-list-auto-float cm-table-align-float';
        this.button.innerHTML = ALIGN_ICON;
        this.button.title = T('table_align_button', '表格对齐');
        this.button.setAttribute('aria-label', T('table_align_button', '表格对齐'));
        this.button.style.display = 'none';
        this.button.addEventListener('mousedown', function (e) {
            e.preventDefault();
            e.stopPropagation();
        });
        this.button.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.openMenu();
        });
        document.body.appendChild(this.button);

        this.insertButton = document.createElement('button');
        this.insertButton.type = 'button';
        this.insertButton.className =
            'cm-list-auto-float cm-table-insert-float';
        this.insertButton.innerHTML = INSERT_ICON;
        this.insertButton.title = T('table_insert_button', '插入行/列');
        this.insertButton.setAttribute(
            'aria-label', T('table_insert_button', '插入行/列'));
        this.insertButton.style.display = 'none';
        this.insertButton.addEventListener('mousedown', function (e) {
            e.preventDefault();
            e.stopPropagation();
        });
        this.insertButton.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.openInsertMenu();
        });
        document.body.appendChild(this.insertButton);

        this.onScroll = () => {
            if (menuEl) closeMenu();
            this.schedule();
        };
        view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
        window.addEventListener('resize', this.onScroll);
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => this.schedule());
            this.resizeObserver.observe(view.dom);
        }
        this.schedule();
    }

    schedule() {
        if (this.timer) return;
        this.timer = setTimeout(() => {
            this.timer = 0;
            this.updatePosition();
        }, 0);
    }

    update(update) {
        if (update.docChanged || update.selectionSet) {
            if (menuEl) closeMenu();
        }
        this.schedule();
    }

    hide() {
        this.button.style.display = 'none';
        this.insertButton.style.display = 'none';
        if (menuEl) closeMenu();
    }

    updatePosition() {
        this.button.title = T('table_align_button', '表格对齐');
        this.button.setAttribute('aria-label', T('table_align_button', '表格对齐'));
        this.insertButton.title = T('table_insert_button', '插入行/列');
        this.insertButton.setAttribute(
            'aria-label', T('table_insert_button', '插入行/列'));

        const info = tableAtCursor(this.view);
        if (!info) {
            this.hide();
            return;
        }

        const coords = this.view.coordsAtPos(info.cell.leftPipe);
        if (!coords) {
            this.hide();
            return;
        }
        const editorRect = this.view.dom.getBoundingClientRect();
        if (!editorRect.width || !editorRect.height) {
            this.hide();
            return;
        }
        if (coords.bottom < editorRect.top || coords.top > editorRect.bottom) {
            this.hide();
            return;
        }

        // 与表格序号 ⚡ 同格时上下排列：⚡ 在上，对齐按钮在下。
        let stacked = false;
        try {
            const numInfo = numberColumnAtCursor(this.view);
            stacked = !!(numInfo && numInfo.col === info.col &&
                numInfo.lineNo === info.lineNo);
        } catch (e) { /* ignore */ }

        const pipeCenter = (coords.left + coords.right) / 2;
        let left = pipeCenter - BUTTON_SIZE / 2;
        let top = (coords.top + coords.bottom) / 2 - BUTTON_SIZE / 2;
        if (stacked) top += BUTTON_SIZE / 2 + 1;

        const maxLeft = window.innerWidth - BUTTON_SIZE - 4;
        if (left > maxLeft) left = maxLeft;
        if (left < 4) left = 4;

        this.button.style.display = 'flex';
        this.button.style.left = left + 'px';
        this.button.style.top = Math.max(2, top) + 'px';

        this.insertButton.style.display = 'flex';
        this.insertButton.style.left = left + 'px';
        this.insertButton.style.top = Math.max(2, top + BUTTON_SIZE + 1) + 'px';
    }

    openInsertMenu() {
        const info = tableAtCursor(this.view);
        if (!info) return;
        openInsertMenu(this.view, info, this.insertButton);
    }

    openMenu() {
        const info = tableAtCursor(this.view);
        if (!info) return;
        const align = alignmentOf(info.delimCell.text);
        openMenu(this.view, { table: info.table, col: info.col, align: align },
            this.button);
    }

    destroy() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = 0;
        this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
        window.removeEventListener('resize', this.onScroll);
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
            this.resizeObserver = null;
        }
        if (menuEl) closeMenu();
        if (this.button.parentNode) this.button.parentNode.removeChild(this.button);
        if (this.insertButton.parentNode) {
            this.insertButton.parentNode.removeChild(this.insertButton);
        }
    }
}

const tableAlignOverlay = ViewPlugin.fromClass(TableAlignPlugin);

export function tableColumnAlign() {
    return [tableAlignOverlay];
}
