// ============================================================
//  MarkEase 表格序号自动编号（v2.2.2）
//  - 识别表格中的序号列（数字 / 字母 / 中文数字）
//  - ★ v2.2.2：支持带前缀 / 后缀的序号（P0、第1条、1号…），由 table-model 解析
//  - 修改序号或删除整行后，自动续号
//  - 多组序号只影响当前连续组
//  - 光标在序号单元格时显示 ⚡，菜单提供自动编号 / 手动编号
// ============================================================
import { EditorState, StateField, StateEffect } from './vendor/state.mjs';
import { ViewPlugin } from './vendor/view.mjs';
import {
    tableAtCursor,
    numberColumnAtCursor,
    findTableAt,
    rowCells,
    detectNumberColumn,
    getNumberGroups,
    groupAtLine,
    mergeRestoreGroup,
    parseNumberLabel,
    formatNumberLabel,
    isLeadingZeroDeletion,
} from './table-model.js';

const addPrompt = StateEffect.define();
const removePrompt = StateEffect.define();
const addManual = StateEffect.define();
const removeManual = StateEffect.define();

function T(key, fallback) {
    try {
        if (window.I18N && typeof window.I18N.t === 'function') {
            return window.I18N.t(key);
        }
    } catch (e) { /* ignore */ }
    return fallback || key;
}

function rangeOverlaps(a, b) {
    return a.from < b.to && b.from < a.to;
}

function mapRange(range, changes) {
    const from = changes.mapPos(range.from, -1);
    const to = changes.mapPos(range.to, 1);
    if (to <= from) return null;
    return { from: from, to: to };
}

function mapPrompt(prompt, changes) {
    const range = mapRange(prompt, changes);
    if (!range) return null;
    const targets = [];
    for (const t of prompt.targets || []) {
        const from = changes.mapPos(t.from, -1);
        const to = changes.mapPos(t.to, 1);
        if (to > from) {
            targets.push({
                from: from,
                to: to,
                oldText: t.oldText,
                newText: t.newText,
            });
        }
    }
    return {
        from: range.from,
        to: range.to,
        manual: !!prompt.manual,
        targets: targets,
    };
}

export const tableNumberField = StateField.define({
    create() {
        return { prompts: [], manual: [] };
    },
    update(value, tr) {
        let prompts = [];
        for (const p of value.prompts) {
            const mapped = mapPrompt(p, tr.changes);
            if (mapped) prompts.push(mapped);
        }
        if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) {
            prompts = [];
        }
        let manual = [];
        for (const r of value.manual) {
            const mapped = mapRange(r, tr.changes);
            if (mapped) manual.push(mapped);
        }
        if (isFullDocumentReplace(tr)) {
            prompts = [];
            manual = [];
        }
        for (const effect of tr.effects) {
            if (effect.is(addPrompt)) {
                const p = effect.value;
                prompts = prompts.filter(x => !rangeOverlaps(x, p));
                prompts.push(p);
            } else if (effect.is(removePrompt)) {
                const r = effect.value;
                prompts = prompts.filter(x => !rangeOverlaps(x, r));
            } else if (effect.is(addManual)) {
                const r = effect.value;
                manual = manual.filter(x => !rangeOverlaps(x, r));
                manual.push(r);
            } else if (effect.is(removeManual)) {
                const r = effect.value;
                manual = manual.filter(x => !rangeOverlaps(x, r));
            }
        }
        return { prompts: prompts, manual: manual };
    }
});

function isUserEdit(tr) {
    if (tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop')) {
        return false;
    }
    return tr.isUserEvent('input') || tr.isUserEvent('delete');
}

function isFullDocumentReplace(tr) {
    const oldLen = tr.startState.doc.length;
    let count = 0;
    let full = false;
    tr.changes.iterChanges(function (fromA, toA) {
        count++;
        full = (count === 1 && fromA === 0 && toA === oldLen);
    });
    return count === 1 && full;
}

function touchesManual(tr, manualRanges) {
    if (!manualRanges.length) return false;
    let hit = false;
    tr.changes.iterChangedRanges(function (fromA, toA) {
        if (hit) return;
        for (const r of manualRanges) {
            if (fromA < r.to && (toA > r.from ||
                (fromA === toA && fromA >= r.from && fromA <= r.to))) {
                hit = true;
                return;
            }
        }
    });
    return hit;
}

function mayAffectTable(tr) {
    const doc = tr.startState.doc;
    let hit = false;
    tr.changes.iterChanges(function (fromA, toA, fromB, toB, inserted) {
        if (hit) return;
        const ins = inserted.toString();
        const oldText = doc.sliceString(fromA, toA);
        if (ins.indexOf('|') >= 0 || oldText.indexOf('|') >= 0 ||
            ins.indexOf('\n') >= 0 || oldText.indexOf('\n') >= 0) {
            hit = true;
            return;
        }
        const line = doc.lineAt(Math.min(fromA, doc.length));
        if (line.text.indexOf('|') >= 0) hit = true;
    });
    return hit;
}

function groupRange(doc, group) {
    if (!group || !group.rows.length) return null;
    const first = doc.line(group.startLine);
    const last = doc.line(group.endLine);
    return { from: first.from, to: last.to };
}

function groupNumberWidth(group) {
    const first = group && group.rows && group.rows[0];
    return first && first.label && first.label.kind === 'arabic'
        ? first.label.width : 0;
}

function groupCells(group, startIndex, startValue, widthOverride, skipTargetIndex) {
    const changes = [];
    const targets = [];
    for (let i = startIndex; i < group.rows.length; i++) {
        const row = group.rows[i];
        const cell = row.cells[group.col];
        if (!cell) continue;
        const text = formatNumberLabel(
            row.label, startValue + (i - startIndex), widthOverride);
        if (text === cell.text) continue;
        changes.push({ from: cell.from, to: cell.to, insert: text });
        if (i === skipTargetIndex) continue;
        targets.push({
            from: cell.from,
            to: cell.from + text.length,
            oldText: cell.text,
            newText: text,
        });
    }
    return { changes: changes, targets: targets };
}

function mapPosThroughChanges(pos, changes) {
    let delta = 0;
    for (const c of changes) {
        if (c.to <= pos) {
            delta += c.insert.length - (c.to - c.from);
        }
    }
    return pos + delta;
}

function buildResult(tr, changes, group) {
    if (!changes.length) return null;
    const sorted = changes.slice().sort((a, b) => a.from - b.from);
    let delta = 0;
    const targets = [];
    const out = [];
    for (const c of sorted) {
        const finalFrom = c.from + delta;
        const finalTo = finalFrom + c.insert.length;
        targets.push({
            from: finalFrom,
            to: finalTo,
            oldText: tr.newDoc.sliceString(c.from, c.to),
            newText: c.insert,
        });
        out.push({ from: c.from, to: c.to, insert: c.insert });
        delta += c.insert.length - (c.to - c.from);
    }
    const range = groupRange(tr.newDoc, group);
    if (!range) return null;
    const from = mapPosThroughChanges(range.from, sorted);
    const to = mapPosThroughChanges(range.to, sorted);
    if (to <= from) return null;
    return {
        changes: out,
        prompt: { from: from, to: to, manual: false, targets: targets },
    };
}

function findGroupNear(doc, pos) {
    const safe = Math.max(0, Math.min(pos, doc.length));
    const lineNo = doc.lineAt(safe).number;
    const candidates = [lineNo, lineNo - 1, lineNo + 1];
    for (const ln of candidates) {
        if (ln < 1 || ln > doc.lines) continue;
        const table = findTableAt(doc, ln);
        if (!table || ln <= table.delim) continue;
        const col = detectNumberColumn(doc, table);
        if (col === null) continue;
        const groups = getNumberGroups(doc, table, col);
        const group = groupAtLine(groups, ln);
        if (group) return { table: table, col: col, groups: groups, group: group };
    }
    return null;
}

function deletedTableGroups(oldDoc, fromA, toA) {
    const startLine = oldDoc.lineAt(fromA).number;
    const endLine = oldDoc.lineAt(Math.min(toA - 1, oldDoc.length)).number;
    const out = [];
    for (let ln = startLine; ln <= endLine; ln++) {
        const line = oldDoc.line(ln);
        const needTo = (ln < oldDoc.lines) ? line.to + 1 : line.to;
        if (!(fromA <= line.from && toA >= needTo)) continue;
        const table = findTableAt(oldDoc, ln);
        if (!table || ln <= table.delim) continue;
        const col = detectNumberColumn(oldDoc, table);
        if (col === null) continue;
        const groups = getNumberGroups(oldDoc, table, col);
        const group = groupAtLine(groups, ln);
        if (!group) continue;
        out.push({ lineNo: ln, table: table, col: col, group: group });
    }
    return out;
}

function computeAutoChanges(tr) {
    const oldDoc = tr.startState.doc;
    const newDoc = tr.newDoc;
    const edits = [];
    tr.changes.iterChanges(function (fromA, toA, fromB, toB, inserted) {
        edits.push({
            fromA: fromA,
            toA: toA,
            fromB: fromB,
            toB: toB,
            text: inserted.toString(),
        });
    });

    // 1) 删除整行：重新编号删除位置所在的当前组
    for (const e of edits) {
        if (!(e.toA > e.fromA)) continue;
        const deleted = deletedTableGroups(oldDoc, e.fromA, e.toA);
        if (!deleted.length) continue;
        const first = deleted[0];
        const deletedLines = new Set(deleted.map(d => d.lineNo));
        const remaining = first.group.rows.filter(
            r => !deletedLines.has(r.lineNo));
        if (!remaining.length) continue;
        // 从当前组剩下的第一行定位；避免删除组尾时误找到下一组
        const anchorOld = oldDoc.line(remaining[0].lineNo).from;
        const anchorNew = tr.changes.mapPos(anchorOld, -1);
        const near = findGroupNear(newDoc, anchorNew);
        if (!near) continue;
        // 只处理原表格：避免把删除位置下面的另一张表当成当前组
        try {
            const oldStart = oldDoc.line(first.table.start).from;
            const mappedStart = tr.changes.mapPos(oldStart, -1);
            const mappedLine = newDoc.lineAt(
                Math.max(0, Math.min(mappedStart, newDoc.length))).number;
            const sameTable = findTableAt(newDoc, mappedLine);
            if (!sameTable || sameTable.start !== near.table.start) continue;
        } catch (err) {
            continue;
        }
        const startValue = deletedLines.has(first.group.startLine)
            ? 1 : first.group.rows[0].label.value;
        const result = groupCells(
            near.group, 0, startValue, groupNumberWidth(first.group));
        const built = buildResult(tr, result.changes, near.group);
        if (built) return built;
    }

    // 2) 修改序号单元格：保留用户输入，后续行从新值 +1 续号
    for (const e of edits) {
        if (e.text.indexOf('\n') >= 0) continue;
        if (oldDoc.sliceString(e.fromA, e.toA).indexOf('\n') >= 0) continue;
        const oldLineNo = oldDoc.lineAt(e.fromA).number;
        const oldTable = findTableAt(oldDoc, oldLineNo);
        if (!oldTable || oldLineNo <= oldTable.delim) continue;
        const oldCol = detectNumberColumn(oldDoc, oldTable);
        if (oldCol === null) continue;
        const oldCells = rowCells(oldDoc, oldLineNo);
        if (!oldCells || oldCol >= oldCells.length) continue;
        const oldCell = oldCells[oldCol];
        if (!(e.fromA <= oldCell.to && e.toA >= oldCell.from)) continue;
        const oldLabel = parseNumberLabel(oldCell.text);
        if (!oldLabel) continue;

        const newPos = tr.changes.mapPos(oldCell.from, -1);
        const newLineNo = newDoc.lineAt(
            Math.max(0, Math.min(newPos, newDoc.length))).number;
        const newTable = findTableAt(newDoc, newLineNo);
        if (!newTable || newLineNo <= newTable.delim) continue;
        const newCells = rowCells(newDoc, newLineNo);
        if (!newCells) continue;
        const newCol = detectNumberColumn(newDoc, newTable);
        if (newCol === null || newCol >= newCells.length) continue;
        const newLabel = parseNumberLabel(newCells[newCol].text);
        if (!newLabel || newLabel.kind !== oldLabel.kind) continue;

        const oldGroups = getNumberGroups(oldDoc, oldTable, oldCol);
        const oldGroup = groupAtLine(oldGroups, oldLineNo);
        if (!oldGroup) continue;
        const width = isLeadingZeroDeletion(oldLabel.core, newLabel.core)
            ? newLabel.width
            : Math.max(groupNumberWidth(oldGroup), newLabel.width || 0);

        // 序号列必须还是同一列，避免修改后识别结果变化导致改错列
        if (newCol !== oldCol) continue;

        const idx = oldGroup.rows.findIndex(r => r.lineNo === oldLineNo);
        if (idx < 0) continue;

        // ★ v2.2.2 修复：后续行按“修改前的那一组”续号。
        //   之前用修改后的文档重新分组：把 P0 改成 P6 后，后面的 P1…P6
        //   数值都比新值小，会被判成“重新从 1 开始”的新组，导致不续号。
        //   单行单元格编辑不会增删行，因此行号可以直接沿用。
        const changes = [];
        for (let i = idx + 1; i < oldGroup.rows.length; i++) {
            const row = oldGroup.rows[i];
            const cells = rowCells(newDoc, row.lineNo);
            if (!cells || oldCol >= cells.length) continue;
            const cell = cells[oldCol];
            const text = formatNumberLabel(
                row.label, newLabel.value + (i - idx), width);
            if (text === cell.text) continue;
            changes.push({ from: cell.from, to: cell.to, insert: text });
        }
        if (!changes.length) continue;
        const built = buildResult(tr, changes, oldGroup);
        if (built) return built;
    }

    return null;
}

// ---------------- 菜单与动作 ----------------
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

function menuButton(text, onClick, active) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'list-auto-menu-item' + (active ? ' is-active' : '');
    btn.textContent = text;
    btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        onClick();
    });
    return btn;
}

function applyManual(view, info) {
    const changes = [];
    const prompt = info.prompt;
    if (prompt) {
        for (const t of prompt.targets || []) {
            if (t.from < 0 || t.to > view.state.doc.length) continue;
            if (view.state.sliceDoc(t.from, t.to) !== t.newText) continue;
            changes.push({ from: t.from, to: t.to, insert: t.oldText });
        }
    }
    changes.sort((a, b) => a.from - b.from);
    const from = mapPosThroughChanges(info.range.from, changes);
    const to = mapPosThroughChanges(info.range.to, changes);
    view.dispatch({
        changes: changes,
        effects: [
            removePrompt.of({ from: info.range.from, to: info.range.to }),
            addManual.of({ from: from, to: to }),
        ],
    });
}

function applyKeepAuto(view, info) {
    view.dispatch({
        effects: [
            removePrompt.of({ from: info.range.from, to: info.range.to }),
            removeManual.of({ from: info.range.from, to: info.range.to }),
        ],
    });
}

function applyRestoreAuto(view, info) {
    const near = findGroupNear(view.state.doc, info.range.from);
    if (!near) {
        view.dispatch({
            effects: [
                removePrompt.of({ from: info.range.from, to: info.range.to }),
                removeManual.of({ from: info.range.from, to: info.range.to }),
            ],
        });
        return;
    }
    // ★ v2.2.2：手动编号后首行被改成更大的值（P0 → P2）时，分组会在
    //   “数值回落”处断开；这里把紧随其后的同格式组并回来，从当前行的
    //   值开始重新编号（P2、P3、P4…）。
    const group = mergeRestoreGroup(near.groups, near.group);
    const result = groupCells(
        group, 0, group.firstValue, groupNumberWidth(group));
    const range = groupRange(view.state.doc, group);
    if (!range) return;
    const changes = result.changes;
    const from = mapPosThroughChanges(range.from, changes);
    const to = mapPosThroughChanges(range.to, changes);
    view.dispatch({
        changes: changes,
        effects: [
            removePrompt.of({ from: from, to: to }),
            removeManual.of({ from: from, to: to }),
        ],
    });
}

function applyManualMode(view, info) {
    if (info.prompt) {
        applyManual(view, info);
        return;
    }
    view.dispatch({
        effects: [
            removePrompt.of({ from: info.range.from, to: info.range.to }),
            addManual.of({ from: info.range.from, to: info.range.to }),
        ],
    });
}

function openMenu(view, info, anchorEl) {
    closeMenu();
    const menu = document.createElement('div');
    menu.className = 'list-auto-menu';
    menu.setAttribute('role', 'menu');

    const title = document.createElement('div');
    title.className = 'list-auto-menu-title';
    title.textContent = T('table_number_title', '表格序号');
    menu.appendChild(title);

    menu.appendChild(menuButton(T('list_number_auto', '自动编号'), function () {
        if (info.manual) applyRestoreAuto(view, info);
        else applyKeepAuto(view, info);
    }, !info.manual));
    menu.appendChild(menuButton(T('list_number_manual', '手动编号'), function () {
        applyManualMode(view, info);
    }, !!info.manual));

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

function tableNumberAtCursor(view) {
    const info = numberColumnAtCursor(view);
    if (!info) return null;
    const range = groupRange(view.state.doc, info.group);
    if (!range) return null;
    const state = view.state.field(tableNumberField);
    const prompt = state.prompts.find(p => rangeOverlaps(p, range)) || null;
    const manual = state.manual.some(r => rangeOverlaps(r, range));
    return {
        table: info.table,
        col: info.col,
        group: info.group,
        cells: info.cells,
        lineNo: info.lineNo,
        range: range,
        prompt: prompt,
        manual: manual,
    };
}

// ---------------- 浮层按钮 ----------------
const BUTTON_SIZE = 24;

class TableNumberPlugin {
    constructor(view) {
        this.view = view;
        this.timer = 0;
        this.button = document.createElement('button');
        this.button.type = 'button';
        this.button.className = 'cm-list-auto-float cm-table-number-float';
        this.button.textContent = '⚡';
        this.button.title = T('table_number_button', '表格序号编号');
        this.button.setAttribute('aria-label', T('table_number_button', '表格序号编号'));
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
        if (menuEl) closeMenu();
    }

    updatePosition() {
        this.button.title = T('table_number_button', '表格序号编号');
        this.button.setAttribute('aria-label', T('table_number_button', '表格序号编号'));
        const info = tableNumberAtCursor(this.view);
        if (!info) {
            this.hide();
            return;
        }
        const coords = this.view.coordsAtPos(info.cells[info.col].leftPipe);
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

        // 与对齐按钮上下排列：⚡ 在上，对齐按钮在下
        const pipeCenter = (coords.left + coords.right) / 2;
        let left = pipeCenter - BUTTON_SIZE / 2;
        let top = (coords.top + coords.bottom) / 2 - BUTTON_SIZE / 2;
        top -= BUTTON_SIZE / 2 + 1;

        const maxLeft = window.innerWidth - BUTTON_SIZE - 4;
        if (left > maxLeft) left = maxLeft;
        if (left < 4) left = 4;

        this.button.style.display = 'flex';
        this.button.style.left = left + 'px';
        this.button.style.top = Math.max(2, top) + 'px';
    }

    openMenu() {
        const info = tableNumberAtCursor(this.view);
        if (!info) return;
        openMenu(this.view, info, this.button);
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
    }
}

const tableNumberOverlay = ViewPlugin.fromClass(TableNumberPlugin);

// ---------------- 扩展入口 ----------------
export function tableAutoNumber() {
    return [tableNumberField, autoFilter, tableNumberOverlay];
}

// ============================================================
//  ★ v2.2.2：表格序号“自动 / 手动”共享状态
//
//  预览区表格工具（双击单元格后的 ⚡）与编辑区共用同一份状态，
//  保证同一组序号在两个窗口中模式一致。位置均为 Markdown 绝对偏移。
// ============================================================
export function tableGroupManualAt(state, from) {
    if (!state) return false;
    const field = state.field(tableNumberField, false);
    if (!field) return false;
    return (field.manual || []).some(function (r) {
        return from >= r.from && from <= r.to;
    });
}

export function setTableGroupManual(view, from, to, manual) {
    if (!view) return false;
    const range = { from: from, to: to };
    view.dispatch({
        effects: manual
            ? [removePrompt.of(range), addManual.of(range)]
            : [removePrompt.of(range), removeManual.of(range)],
    });
    return true;
}

const autoFilter = EditorState.transactionFilter.of(function (tr) {
    if (!tr.docChanged || !isUserEdit(tr)) return tr;
    if (!tr.startState.field(tableNumberField)) return tr;
    if (!mayAffectTable(tr)) return tr;

    const state = tr.startState.field(tableNumberField);
    if (touchesManual(tr, state.manual)) return tr;

    let result = null;
    try {
        result = computeAutoChanges(tr);
    } catch (e) {
        console.warn('[table-autonumber] compute failed', e);
        return tr;
    }
    if (!result || !result.changes.length) return tr;

    return [
        {
            changes: tr.changes,
            selection: tr.selection,
            effects: tr.effects,
            annotations: tr.annotations,
            scrollIntoView: tr.scrollIntoView,
        },
        {
            changes: result.changes,
            sequential: true,
            filter: false,
            effects: [addPrompt.of(result.prompt)],
        },
    ];
});
