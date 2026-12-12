// ============================================================
//  MarkEase 预览区表格工具（v2.2.0）
//  双击进入表格单元格编辑时，在表格左侧显示序号 ⚡ / 对齐按钮。
// ============================================================
import {
    makeSourceDoc,
    findTableAt,
    rowCells,
    detectNumberColumn,
    getNumberGroups,
    groupAtLine,
    mergeRestoreGroup,
    parseNumberLabel,
    formatNumberLabel,
    isLeadingZeroDeletion,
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

function findTableByIndex(index) {
    if (index === null || index === undefined || index === '') return null;
    return document.querySelector(
        'table[data-md-table-index="' + String(index) + '"]');
}

export function createPreviewTableTools(options) {
    const getContent = options.getContent;
    const applyContent = options.applyContent;
    const exitCell = options.exitCell;
    const getPreviewEl = options.getPreviewEl;
    // ★ v2.2.2：与编辑区共享的表格序号自动/手动状态
    const numberMode = options.numberMode || null;

    let state = null;
    let menuEl = null;
    let menuCleanup = null;
    let lastAuto = null;
    const manualTables = new Set();

    function tableIndex(tableEl) {
        return tableEl ? tableEl.getAttribute('data-md-table-index') : null;
    }

    // 组在整篇 Markdown 中的绝对范围（供编辑区 StateField 使用）
    function absGroupRange(info, group) {
        if (!info || !group) return null;
        const first = info.doc.line(group.startLine);
        const last = info.doc.line(group.endLine);
        return { from: info.start + first.from, to: info.start + last.to };
    }

    function isGroupManual(info, group) {
        if (numberMode && info && group) {
            return !!numberMode.isManual(info.start + info.doc.line(group.startLine).from);
        }
        return manualTables.has(String(tableIndex(info && info.tableEl)));
    }

    function markGroupManual(info, group, manual) {
        if (numberMode && info && group) {
            const r = absGroupRange(info, group);
            if (r) numberMode.setManual(r.from, r.to, !!manual);
        }
        const index = tableIndex(info && info.tableEl);
        if (index != null) {
            if (manual) manualTables.add(String(index));
            else manualTables.delete(String(index));
        }
    }

    function groupKey(index, group) {
        return String(index) + ':' + String(group ? group.startLine : '');
    }

    const alignBtn = document.createElement('button');
    alignBtn.type = 'button';
    alignBtn.className =
        'cm-list-auto-float cm-table-align-float preview-table-tool-float';
    alignBtn.innerHTML = ALIGN_ICON;
    alignBtn.style.display = 'none';
    alignBtn.addEventListener('mousedown', function (e) {
        e.preventDefault();
        e.stopPropagation();
    });
    alignBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openAlignMenu();
    });
    document.body.appendChild(alignBtn);

    const numBtn = document.createElement('button');
    numBtn.type = 'button';
    numBtn.className =
        'cm-list-auto-float cm-table-number-float preview-table-tool-float';
    numBtn.textContent = '⚡';
    numBtn.style.display = 'none';
    numBtn.addEventListener('mousedown', function (e) {
        e.preventDefault();
        e.stopPropagation();
    });
    numBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openNumberMenu();
    });
    document.body.appendChild(numBtn);

    const insertBtn = document.createElement('button');
    insertBtn.type = 'button';
    insertBtn.className =
        'cm-list-auto-float cm-table-insert-float preview-table-tool-float';
    insertBtn.innerHTML = INSERT_ICON;
    insertBtn.style.display = 'none';
    insertBtn.addEventListener('mousedown', function (e) {
        e.preventDefault();
        e.stopPropagation();
    });
    insertBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openInsertMenu();
    });
    document.body.appendChild(insertBtn);

    window.addEventListener('resize', refresh);
    window.addEventListener('scroll', refresh, true);

    function closeMenu() {
        if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
        menuEl = null;
        if (menuCleanup) {
            menuCleanup();
            menuCleanup = null;
        }
    }

    function hide() {
        state = null;
        alignBtn.style.display = 'none';
        numBtn.style.display = 'none';
        insertBtn.style.display = 'none';
        closeMenu();
    }

    function readTable(tableEl) {
        if (!tableEl) return null;
        const start = parseInt(
            tableEl.getAttribute('data-md-table-start'), 10);
        const end = parseInt(tableEl.getAttribute('data-md-table-end'), 10);
        const md = String(getContent() || '');
        if (!Number.isFinite(start) || !Number.isFinite(end) ||
            start < 0 || end > md.length || start >= end) {
            return null;
        }
        const src = md.slice(start, end);
        const doc = makeSourceDoc(src);
        const table = findTableAt(doc, 1);
        if (!table) return null;
        return {
            tableEl: tableEl,
            start: start,
            end: end,
            src: src,
            doc: doc,
            table: table,
        };
    }

    function cellState(cell) {
        if (!cell) return null;
        const tableEl = cell.closest('table');
        const info = readTable(tableEl);
        if (!info) return null;

        const col = parseInt(cell.getAttribute('data-md-col'), 10);
        const row = parseInt(cell.getAttribute('data-md-row'), 10);
        if (!Number.isFinite(col) || !Number.isFinite(row)) return null;

        const tag = (cell.tagName || '').toLowerCase();
        const isHeader = tag === 'th' ||
            cell.getAttribute('data-md-cell-header') === '1' || row === 0;
        const numberCol = detectNumberColumn(info.doc, info.table);
        let numberCell = false;
        let group = null;
        const lineNo = row + 2;
        if (!isHeader && numberCol === col && lineNo <= info.table.end) {
            const cells = rowCells(info.doc, lineNo);
            if (cells && col < cells.length &&
                parseNumberLabel(cells[col].text)) {
                const groups = getNumberGroups(
                    info.doc, info.table, numberCol);
                group = groupAtLine(groups, lineNo);
                numberCell = !!group;
            }
        }

        return {
            cell: cell,
            tableEl: tableEl,
            info: info,
            col: col,
            row: row,
            isHeader: isHeader,
            numberCol: numberCol,
            numberCell: numberCell,
            group: group,
            lineNo: lineNo,
        };
    }

    function show(cell) {
        hide();
        const next = cellState(cell);
        if (!next) return;
        state = next;
        refresh();
    }

    function refresh() {
        if (!state) return;
        const cell = state.cell;
        if (!cell || !cell.isConnected ||
            cell.getAttribute('contenteditable') !== 'true') {
            hide();
            return;
        }

        const cellRect = cell.getBoundingClientRect();
        const previewEl = getPreviewEl && getPreviewEl();
        const previewRect = previewEl
            ? previewEl.getBoundingClientRect()
            : { left: 0 };

        let left = cellRect.left - 30;
        if (left < previewRect.left + 2) left = previewRect.left + 2;
        if (left < 2) left = 2;

        const center = (cellRect.top + cellRect.bottom) / 2;
        const alignTop = state.numberCell ? center + 1 : center - BUTTON_SIZE / 2;
        const numTop = center - BUTTON_SIZE / 2 - 25;
        const insertTop = alignTop + BUTTON_SIZE + 1;

        alignBtn.title = T('table_align_button', '表格对齐');
        alignBtn.setAttribute('aria-label', T('table_align_button', '表格对齐'));
        numBtn.title = T('table_number_button', '表格序号编号');
        numBtn.setAttribute('aria-label', T('table_number_button', '表格序号编号'));
        insertBtn.title = T('table_insert_button', '插入行/列');
        insertBtn.setAttribute('aria-label', T('table_insert_button', '插入行/列'));

        alignBtn.style.display = 'flex';
        alignBtn.style.left = left + 'px';
        alignBtn.style.top = Math.max(2, alignTop) + 'px';

        insertBtn.style.display = 'flex';
        insertBtn.style.left = left + 'px';
        insertBtn.style.top = Math.max(2, insertTop) + 'px';

        if (state.numberCell) {
            numBtn.style.display = 'flex';
            numBtn.style.left = left + 'px';
            numBtn.style.top = Math.max(2, numTop) + 'px';
        } else {
            numBtn.style.display = 'none';
        }
    }

    function menuButton(text, active, onClick, disabled) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'list-auto-menu-item' +
            (active ? ' is-active' : '') +
            (disabled ? ' disabled' : '');
        btn.textContent = text;
        if (disabled) {
            btn.disabled = true;
            return btn;
        }
        // ★ 关键：菜单在预览区外，默认 mousedown 会把焦点从正在编辑的
        //   单元格抢走，blur 立即触发 exitEditable → 整个预览重渲染，
        //   菜单被移除、state 被清空，于是“对齐/插入行”看起来没反应。
        //   阻止默认聚焦，让点击动作完整走完，再由 commitAndFindTable
        //   主动提交单元格。
        btn.addEventListener('mousedown', function (e) {
            e.preventDefault();
            e.stopPropagation();
        });
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            closeMenu();
            onClick();
        });
        return btn;
    }

    function keepCellFocus(e) {
        e.preventDefault();
        e.stopPropagation();
    }

    function placeMenu(anchor) {
        const rect = anchor.getBoundingClientRect();
        const mw = menuEl.offsetWidth;
        const mh = menuEl.offsetHeight;
        let left = rect.right + 8;
        let top = rect.top - 4;
        if (left + mw > window.innerWidth - 8) left = rect.left - mw - 8;
        if (top + mh > window.innerHeight - 8) top = window.innerHeight - mh - 8;
        if (top < 8) top = 8;
        menuEl.style.left = Math.max(8, left) + 'px';
        menuEl.style.top = top + 'px';
    }

    function bindMenuClose() {
        const onDown = function (e) {
            if (menuEl && !menuEl.contains(e.target)) closeMenu();
        };
        const onKey = function (e) {
            if (e.key === 'Escape') closeMenu();
        };
        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        menuCleanup = function () {
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }

    function openAlignMenu() {
        if (!state) return;
        closeMenu();
        const delim = rowCells(state.info.doc, state.info.table.delim);
        if (!delim || state.col >= delim.length) return;
        const active = alignmentOf(delim[state.col].text);

        const menu = document.createElement('div');
        menu.className = 'list-auto-menu';
        menu.setAttribute('role', 'menu');
        const title = document.createElement('div');
        title.className = 'list-auto-menu-title';
        title.textContent = T('table_align_title', '表格对齐');
        menu.appendChild(title);
        const options = [
            ['default', T('table_align_default', '默认')],
            ['left', T('table_align_left', '左对齐')],
            ['center', T('table_align_center', '居中')],
            ['right', T('table_align_right', '右对齐')],
        ];
        for (const opt of options) {
            menu.appendChild(menuButton(opt[1], active === opt[0], function () {
                applyAlignment(opt[0]);
            }));
        }
        document.body.appendChild(menu);
        menuEl = menu;
        menu.addEventListener('mousedown', keepCellFocus, true);
        bindMenuClose();
        placeMenu(alignBtn);
    }

    function openNumberMenu() {
        if (!state) return;
        closeMenu();
        const menu = document.createElement('div');
        menu.className = 'list-auto-menu';
        menu.setAttribute('role', 'menu');
        const title = document.createElement('div');
        title.className = 'list-auto-menu-title';
        title.textContent = T('table_number_title', '表格序号');
        menu.appendChild(title);
        let manual = false;
        if (state.group) {
            manual = isGroupManual(state.info, state.group);
        }
        menu.appendChild(menuButton(T('list_number_auto', '自动编号'), !manual,
            function () {
                applyNumberAuto();
            }));
        menu.appendChild(menuButton(T('list_number_manual', '手动编号'), manual,
            function () {
                applyNumberManual();
            }));
        document.body.appendChild(menu);
        menuEl = menu;
        menu.addEventListener('mousedown', keepCellFocus, true);
        bindMenuClose();
        placeMenu(numBtn);
    }

    function openInsertMenu() {
        if (!state) return;
        closeMenu();
        const menu = document.createElement('div');
        menu.className = 'list-auto-menu';
        menu.setAttribute('role', 'menu');
        const title = document.createElement('div');
        title.className = 'list-auto-menu-title';
        title.textContent = T('table_insert_title', '插入行/列');
        menu.appendChild(title);
        const isHeader = !!state.isHeader;
        menu.appendChild(menuButton(
            T('table_insert_row_before', '在上一行前插入'),
            false, function () { insertRow('before'); }, isHeader));
        menu.appendChild(menuButton(
            T('table_insert_row_after', '在下一行后插入'),
            false, function () { insertRow('after'); }, false));
        menu.appendChild(menuButton(
            T('table_insert_col_before', '在左侧插入列'),
            false, function () { insertColumn('before'); }));
        menu.appendChild(menuButton(
            T('table_insert_col_after', '在右侧插入列'),
            false, function () { insertColumn('after'); }));
        document.body.appendChild(menu);
        menuEl = menu;
        menu.addEventListener('mousedown', keepCellFocus, true);
        bindMenuClose();
        placeMenu(insertBtn);
    }


    function applyTableChanges(info, changes) {
        if (!changes.length) return;
        const sorted = changes.slice().sort((a, b) => b.from - a.from);
        let tableSrc = info.src;
        for (const c of sorted) {
            tableSrc = tableSrc.slice(0, c.from) + c.insert + tableSrc.slice(c.to);
        }
        const md = String(getContent() || '');
        const newMd = md.slice(0, info.start) + tableSrc + md.slice(info.end);
        if (newMd !== md) applyContent(newMd);
    }

    function leadingIndent(lineText) {
        const m = /^(\s*)/.exec(lineText || '');
        return m ? m[1] : '';
    }

    function emptyRowLine(lineText, count) {
        const prefix = leadingIndent(lineText);
        const body = String(lineText || '').slice(prefix.length);
        const hasLead = /^\|/.test(body);
        const hasTrail = /\|\s*$/.test(body);
        const cells = Array(count).fill('    ');
        return prefix + (hasLead ? '|' : '') + cells.join('|') +
            (hasTrail ? '|' : '');
    }

    function insertRow(side) {
        if (!state) return;
        const index = state.tableEl.getAttribute('data-md-table-index');
        const row = state.row;
        const isHeader = state.isHeader;
        // 表头之前插入会破坏 Markdown 表格结构；表头“之后”可以插入首行。
        if (isHeader && side !== 'after') return;
        const tableEl = commitAndFindTable(index);
        if (!tableEl) return;
        const info = readTable(tableEl);
        if (!info) return;
        const delim = rowCells(info.doc, info.table.delim);
        const count = delim ? delim.length : 0;
        if (!count) return;

        // targetLine：新行要插到这一行之前
        let targetLine;
        if (isHeader) {
            targetLine = info.table.delim + 1;   // 表头后 = 分隔行之后
        } else {
            if (row <= 0) return;
            targetLine = (side === 'before') ? row + 2 : row + 3;
        }

        if (targetLine <= info.table.end) {
            const line = info.doc.line(targetLine);
            const rowText = emptyRowLine(line.text, count);
            applyTableChanges(info, [{
                from: line.from, to: line.from, insert: rowText + '\n',
            }]);
        } else {
            // 插到最后一行之后：接在表格末行末尾，避免多出空行
            const lastLine = info.doc.line(info.table.end);
            const rowText = emptyRowLine(lastLine.text, count);
            applyTableChanges(info, [{
                from: lastLine.to, to: lastLine.to, insert: '\n' + rowText,
            }]);
        }
    }

    function insertColumn(side) {
        if (!state) return;
        const index = state.tableEl.getAttribute('data-md-table-index');
        const col = state.col;
        const tableEl = commitAndFindTable(index);
        if (!tableEl) return;
        const info = readTable(tableEl);
        if (!info) return;
        const delimCells = rowCells(info.doc, info.table.delim);
        if (!delimCells || col >= delimCells.length) return;

        const changes = [];
        for (let ln = info.table.start; ln <= info.table.end; ln++) {
            const cells = rowCells(info.doc, ln);
            if (!cells || !cells.length) continue;
            const line = info.doc.line(ln);
            const prefix = leadingIndent(line.text);
            const body = line.text.slice(prefix.length);
            const hasLead = /^\|/.test(body);
            const hasTrail = /\|\s*$/.test(body);
            const arr = cells.map(function (c) { return c.text; });
            const empty = (ln === info.table.delim) ? ' --- ' : '    ';
            const insertAt = (side === 'before') ? col : col + 1;
            arr.splice(insertAt, 0, empty);
            const next = prefix + (hasLead ? '|' : '') + arr.join('|') +
                (hasTrail ? '|' : '');
            if (next !== line.text) {
                changes.push({ from: line.from, to: line.to, insert: next });
            }
        }
        applyTableChanges(info, changes);
    }

    function commitAndFindTable(index) {
        const cell = state.cell;
        hide();
        if (cell && cell.getAttribute('contenteditable') === 'true') {
            exitCell(cell);
        }
        return findTableByIndex(index);
    }

    function applyAlignment(align) {
        if (!state) return;
        const index = state.tableEl.getAttribute('data-md-table-index');
        const col = state.col;
        const tableEl = commitAndFindTable(index);
        if (!tableEl) return;
        const info = readTable(tableEl);
        if (!info) return;
        const delim = rowCells(info.doc, info.table.delim);
        if (!delim || col >= delim.length) return;
        const next = buildAlignmentCell(delim[col].text, align);
        if (next === delim[col].text) return;
        applyTableChanges(info, [{
            from: delim[col].from,
            to: delim[col].to,
            insert: next,
        }]);
    }

    function applyNumberAuto() {
        if (!state) return;
        const index = state.tableEl.getAttribute('data-md-table-index');
        const row = state.row;
        const col = state.col;
        const sourceGroup = state.group;
        const sourceWidth = sourceGroup && sourceGroup.rows &&
            sourceGroup.rows[0] && sourceGroup.rows[0].label &&
            sourceGroup.rows[0].label.kind === 'arabic'
            ? sourceGroup.rows[0].label.width : 0;
        if (sourceGroup) manualTables.delete(String(index));
        const tableEl = commitAndFindTable(index);
        if (!tableEl) return;
        const info = readTable(tableEl);
        if (!info) return;
        const numberCol = detectNumberColumn(info.doc, info.table);
        if (numberCol !== col) return;
        const groups = getNumberGroups(info.doc, info.table, col);
        // ★ v2.2.2：手动编号后首行被改成更大的值时，把紧随其后的
        //   同格式组并回来，从当前行的值开始重新编号。
        const group = mergeRestoreGroup(groups, groupAtLine(groups, row + 2));
        if (!group) return;
        // 与编辑区共享状态：自动编号 → 该组标记为自动
        markGroupManual(info, group, false);

        let widthOverride = sourceWidth;
        const sourceRow = sourceGroup && sourceGroup.rows
            ? sourceGroup.rows.find(r => r.lineNo === row + 2) : null;
        const currentRow = group.rows.find(r => r.lineNo === row + 2);
        if (sourceRow && currentRow) {
            if (isLeadingZeroDeletion(
                sourceRow.label.core, currentRow.label.core)) {
                widthOverride = currentRow.label.width;
            } else {
                widthOverride = Math.max(
                    sourceWidth, currentRow.label.width || 0);
            }
        }

        const changes = [];
        const targets = [];
        for (let i = 0; i < group.rows.length; i++) {
            const r = group.rows[i];
            const cell = r.cells[col];
            if (!cell) continue;
            const text = formatNumberLabel(
                r.label, group.firstValue + i, widthOverride);
            if (text === cell.text) continue;
            changes.push({ from: cell.from, to: cell.to, insert: text });
            if (r.lineNo === row + 2) continue;
            targets.push({
                lineNo: r.lineNo,
                col: col,
                oldText: cell.text,
                newText: text,
            });
        }
        lastAuto = { index: index, targets: targets };
        applyTableChanges(info, changes);
    }

    function autoAfterEdit(cell, oldText, newText) {
        if (!cell || oldText === newText) return false;
        const tableEl = cell.closest('table');
        if (!tableEl || cell.getAttribute('contenteditable') !== 'true') {
            return false;
        }
        const tableIndex = tableEl.getAttribute('data-md-table-index');
        const start = parseInt(tableEl.getAttribute('data-md-table-start'), 10);
        const row = parseInt(cell.getAttribute('data-md-row'), 10);
        const col = parseInt(cell.getAttribute('data-md-col'), 10);
        if (!Number.isFinite(start) || !Number.isFinite(row) ||
            !Number.isFinite(col) || row <= 0) {
            return false;
        }

        const oldLabel = parseNumberLabel(oldText);
        const newLabel = parseNumberLabel(newText);
        if (!oldLabel || !newLabel || oldLabel.kind !== newLabel.kind) {
            return false;
        }

        const md = String(getContent() || '');
        if (start < 0 || start >= md.length) return false;
        const rest = makeSourceDoc(md.slice(start));
        const table = findTableAt(rest, 1);
        if (!table) return false;
        const src = md.slice(start, start + rest.line(table.end).to);
        const doc = makeSourceDoc(src);
        const tableInfo = findTableAt(doc, 1);
        if (!tableInfo) return false;
        const numberCol = detectNumberColumn(doc, tableInfo);
        if (numberCol !== col) return false;
        const lineNo = row + 2;
        if (lineNo > tableInfo.end) return false;
        // ★ v2.2.2：与编辑区共享状态；手动编号的组不再自动续号
        const modeGroups = getNumberGroups(doc, tableInfo, col);
        const modeGroup = groupAtLine(modeGroups, lineNo);
        if (modeGroup &&
            isGroupManual({ start: start, doc: doc, tableEl: tableEl }, modeGroup)) {
            return false;
        }

        const newCells = rowCells(doc, lineNo);
        if (!newCells || col >= newCells.length) return false;

        // ★ v2.2.2 修复：用“修改前的那一组”续号。
        //   之前拿修改后的表格重新分组：把 P0 改成 P6 后，后面的 P1…P6
        //   数值都比新值小，会被判成“重新从 1 开始”的新组，导致不续号。
        //   单元格编辑不会增删行，行号可以直接沿用。
        const oldSrc = src.slice(0, newCells[col].from) + oldText +
            src.slice(newCells[col].to);
        const oldDoc = makeSourceDoc(oldSrc);
        const oldTableInfo = findTableAt(oldDoc, 1);
        if (!oldTableInfo) return false;
        const oldGroups = getNumberGroups(oldDoc, oldTableInfo, col);
        const oldGroup = groupAtLine(oldGroups, lineNo);
        if (!oldGroup) return false;
        const oldIdx = oldGroup.rows.findIndex(r => r.lineNo === lineNo);
        if (oldIdx < 0) return false;

        const baseWidth = oldGroup.rows[0] && oldGroup.rows[0].label
            ? oldGroup.rows[0].label.width : oldLabel.width;
        const widthOverride = isLeadingZeroDeletion(
            oldLabel.core, newLabel.core)
            ? newLabel.width
            : Math.max(baseWidth || 0, newLabel.width || 0);

        const changes = [];
        const targets = [];
        for (let i = oldIdx + 1; i < oldGroup.rows.length; i++) {
            const r = oldGroup.rows[i];
            const cells = rowCells(doc, r.lineNo);
            if (!cells || col >= cells.length) continue;
            const cellInfo = cells[col];
            const text = formatNumberLabel(
                r.label, newLabel.value + (i - oldIdx), widthOverride);
            if (text === cellInfo.text) continue;
            changes.push({
                from: cellInfo.from, to: cellInfo.to, insert: text,
            });
            targets.push({
                lineNo: r.lineNo,
                col: col,
                oldText: cellInfo.text,
                newText: text,
            });
        }
        if (!changes.length) return false;

        const info = {
            tableEl: tableEl,
            start: start,
            end: start + rest.line(table.end).to,
            src: src,
            doc: doc,
            table: tableInfo,
        };
        lastAuto = { index: tableIndex, targets: targets };
        applyTableChanges(info, changes);
        return true;
    }

    function applyNumberManual() {
        if (!state) return;
        const index = state.tableEl.getAttribute('data-md-table-index');
        const row = state.row;
        const col = state.col;
        if (state.group) manualTables.add(String(index));
        const snapshot = (lastAuto && lastAuto.index === index) ? lastAuto : null;
        const tableEl = commitAndFindTable(index);
        if (!tableEl) {
            lastAuto = null;
            return;
        }
        const info = readTable(tableEl);
        if (!info) {
            lastAuto = null;
            return;
        }

        // 与编辑区共享状态：该组标记为手动（即使没有可回滚的自动续号）
        try {
            const numberCol = detectNumberColumn(info.doc, info.table);
            if (numberCol === col) {
                const groups = getNumberGroups(info.doc, info.table, col);
                const group = groupAtLine(groups, row + 2);
                if (group) markGroupManual(info, group, true);
            }
        } catch (e) {
            console.warn('[preview-table] mark manual failed', e);
        }

        if (!snapshot) {
            lastAuto = null;
            return;
        }
        const changes = [];
        for (const t of snapshot.targets || []) {
            const cells = rowCells(info.doc, t.lineNo);
            if (!cells || t.col >= cells.length) continue;
            const cell = cells[t.col];
            if (cell.text !== t.newText) continue;
            changes.push({ from: cell.from, to: cell.to, insert: t.oldText });
        }
        lastAuto = null;
        applyTableChanges(info, changes);
    }

    return {
        show: show,
        hide: hide,
        refresh: refresh,
        autoAfterEdit: autoAfterEdit,
    };
}
