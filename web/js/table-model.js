// ============================================================
//  MarkEase 表格模型（v2.2.0）
//  - 表格定位、单元格定位
//  - 序号列识别 / 编号格式解析 / 分组
//  供 table-align.js 与 table-autonumber.js 共用
// ============================================================

const NUMBER_HEADER_RE = /^(序号|编号|序號|編號|no\.?|no|#|number|item|s\/n)$/i;

function isFenceOpen(text) {
    const m = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(text);
    if (!m) return null;
    return { char: m[1][0], len: m[1].length };
}

export function isInsideFence(doc, lineNo) {
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;
    for (let ln = 1; ln <= lineNo; ln++) {
        const fence = isFenceOpen(doc.line(ln).text);
        if (inFence) {
            if (fence && fence.char === fenceChar && fence.len >= fenceLen) {
                inFence = false;
            }
            continue;
        }
        if (fence) {
            inFence = true;
            fenceChar = fence.char;
            fenceLen = fence.len;
        }
    }
    return inFence;
}

export function isDelimiterRow(text) {
    const trimmed = text.trim();
    if (!trimmed || trimmed.indexOf('|') < 0) return false;

    let body = trimmed;
    if (body.charAt(0) === '|') body = body.slice(1);
    if (body.charAt(body.length - 1) === '|') body = body.slice(0, -1);
    if (!body) return false;

    const cells = body.split('|');
    for (const cell of cells) {
        if (!/^\s*:?-+:?\s*$/.test(cell)) return false;
    }
    return true;
}

// 找到光标所在行所属的表格；返回 { start, end, delim, header }
export function findTableAt(doc, lineNo) {
    const lineText = doc.line(lineNo).text;
    if (lineText.indexOf('|') < 0) return null;
    if (isInsideFence(doc, lineNo)) return null;

    let start = lineNo;
    let end = lineNo;
    while (start > 1) {
        const text = doc.line(start - 1).text;
        if (!text.trim() || text.indexOf('|') < 0) break;
        start--;
    }
    while (end < doc.lines) {
        const text = doc.line(end + 1).text;
        if (!text.trim() || text.indexOf('|') < 0) break;
        end++;
    }

    let delim = -1;
    for (let ln = start; ln <= end; ln++) {
        if (isDelimiterRow(doc.line(ln).text)) {
            delim = ln;
            break;
        }
    }
    if (delim < 0 || delim <= start) return null;
    if (lineNo < delim - 1 || lineNo > end) return null;
    if (lineNo < delim && lineNo !== delim - 1) return null;

    return { start: start, end: end, delim: delim, header: delim - 1 };
}

// 把一行拆成单元格；from/to 是绝对位置，leftPipe 是单元格左侧的“|”位置。
export function rowCells(doc, lineNo) {
    const line = doc.line(lineNo);
    const text = line.text;
    const pipes = [];
    for (let i = 0; i < text.length; i++) {
        if (text.charAt(i) === '|' && (i === 0 || text.charAt(i - 1) !== '\\')) {
            pipes.push(i);
        }
    }
    if (!pipes.length) return null;

    const segments = [];
    let start = 0;
    let leftPipe = null;
    for (const p of pipes) {
        segments.push({ from: start, to: p, leftPipe: leftPipe });
        start = p + 1;
        leftPipe = line.from + p;
    }
    segments.push({ from: start, to: text.length, leftPipe: leftPipe });

    if (segments.length && !text.slice(segments[0].from, segments[0].to).trim()) {
        segments.shift();
        if (segments.length) segments[0].leftPipe = line.from + pipes[0];
    }
    if (segments.length && segments[segments.length - 1].leftPipe !== null &&
        !text.slice(segments[segments.length - 1].from,
            segments[segments.length - 1].to).trim()) {
        segments.pop();
    }

    return segments.map(function (seg) {
        return {
            from: line.from + seg.from,
            to: line.from + seg.to,
            leftPipe: seg.leftPipe === null ? line.from : seg.leftPipe,
            text: text.slice(seg.from, seg.to),
        };
    });
}

export function cellIndexAt(cells, pos) {
    for (let i = 0; i < cells.length; i++) {
        if (cells[i].leftPipe === pos) return i;
    }
    for (let i = 0; i < cells.length; i++) {
        if (pos >= cells[i].from && pos <= cells[i].to) return i;
    }
    if (cells.length && pos > cells[cells.length - 1].to) {
        return cells.length - 1;
    }
    return -1;
}

export function tableAtCursor(view) {
    const doc = view.state.doc;
    const pos = view.state.selection.main.head;
    const lineNo = doc.lineAt(pos).number;
    const table = findTableAt(doc, lineNo);
    if (!table) return null;

    const headerCells = rowCells(doc, table.header);
    const delimCells = rowCells(doc, table.delim);
    if (!headerCells || !delimCells) return null;
    if (headerCells.length !== delimCells.length) return null;

    const cells = rowCells(doc, lineNo);
    if (!cells || !cells.length) return null;
    if (cells.length !== delimCells.length) return null;

    const col = cellIndexAt(cells, pos);
    if (col < 0 || col >= delimCells.length) return null;

    return {
        table: table,
        col: col,
        cell: cells[col],
        delimCell: delimCells[col],
        headerCell: headerCells[col],
        lineNo: lineNo,
    };
}

// ---------------- 序号格式 ----------------

function stripInlineMarkup(text) {
    let s = String(text == null ? '' : text).trim();
    s = s.replace(/^(\*\*|__)([\s\S]*)\1$/, '$2');
    s = s.replace(/^`([\s\S]*)`$/, '$1');
    s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/[*_~`]/g, '');
    return s.trim();
}

function alphaToNumber(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
        const c = s.charAt(i).toUpperCase();
        const code = c.charCodeAt(0);
        if (code < 65 || code > 90) return null;
        n = n * 26 + (code - 64);
    }
    return n;
}

function numberToAlpha(n, lowerCase) {
    let s = '';
    let v = n;
    while (v > 0) {
        v -= 1;
        s = String.fromCharCode(65 + (v % 26)) + s;
        v = Math.floor(v / 26);
    }
    return lowerCase ? s.toLowerCase() : s;
}

const CN_DIGITS = {
    '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
    '五': 5, '六': 6, '七': 7, '八': 8, '九': 9,
};
const CN_UNITS = { '十': 10, '百': 100, '千': 1000 };

function chineseToNumber(s) {
    if (!s) return null;
    if (s === '十') return 10;
    let total = 0;
    let section = 0;
    let number = 0;
    for (let i = 0; i < s.length; i++) {
        const ch = s.charAt(i);
        if (ch in CN_DIGITS) {
            number = CN_DIGITS[ch];
            continue;
        }
        if (ch in CN_UNITS) {
            if (number === 0) number = 1;
            section += number * CN_UNITS[ch];
            number = 0;
            continue;
        }
        return null;
    }
    total = section + number;
    return total > 0 ? total : null;
}

function numberToChinese(n) {
    const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    if (n <= 0) return String(n);
    if (n < 10) return digits[n];
    if (n < 20) return '十' + (n % 10 ? digits[n % 10] : '');
    if (n < 100) {
        return digits[Math.floor(n / 10)] + '十' +
            (n % 10 ? digits[n % 10] : '');
    }
    if (n < 1000) {
        return digits[Math.floor(n / 100)] + '百' +
            (n % 100 ? numberToChinese(n % 100) : '');
    }
    return String(n);
}

// 解析单元格中的序号文本；保留前后空格、** / __ 包裹和 1./1、/1) 后缀。
export function parseNumberLabel(text) {
    const raw = String(text == null ? '' : text);
    const m = /^(\s*)(\*\*|__)?(\s*)([0-9]{1,9}|[A-Za-z]{1,6}|[零〇一二两三四五六七八九十百千]{1,8})([.)、]?)(\s*)(\*\*|__)?(\s*)$/.exec(raw);
    if (!m) return null;
    if ((m[2] || m[7]) && m[2] !== m[7]) return null;

    const core = m[4];
    let kind = '';
    let value = null;
    let width = 0;
    let lowerCase = false;

    if (/^[0-9]+$/.test(core)) {
        kind = 'arabic';
        value = parseInt(core, 10);
        width = core.length;
    } else if (/^[A-Za-z]+$/.test(core)) {
        kind = 'alpha';
        value = alphaToNumber(core);
        lowerCase = core === core.toLowerCase();
    } else {
        kind = 'chinese';
        value = chineseToNumber(core);
    }
    if (!Number.isFinite(value) || value < 1) return null;

    return {
        raw: raw,
        prefix: m[1] + (m[2] || '') + m[3],
        suffix: m[5] || '',
        tail: m[6] + (m[7] || '') + m[8],
        core: core,
        kind: kind,
        value: value,
        width: width,
        lowerCase: lowerCase,
    };
}

export function formatNumberLabel(label, value, widthOverride) {
    let core;
    if (label.kind === 'arabic') {
        core = String(value);
        const width = (Number.isFinite(widthOverride) && widthOverride > 0)
            ? widthOverride : label.width;
        if (width > 0) core = core.padStart(width, '0');
    } else if (label.kind === 'alpha') {
        core = numberToAlpha(value, label.lowerCase);
    } else {
        core = numberToChinese(value);
    }
    return label.prefix + core + label.suffix + label.tail;
}

// 判断用户是否只删除了数字开头的 0（例如 01 → 1、001 → 01）。
// 这种情况下允许用户主动缩短序号位数；替换整个单元格（08 → 7）则不缩短。
export function isLeadingZeroDeletion(oldCore, newCore) {
    const oldText = String(oldCore == null ? '' : oldCore);
    const newText = String(newCore == null ? '' : newCore);
    if (!/^0+/.test(oldText) || !newText) return false;
    if (newText.length >= oldText.length) return false;
    for (let cut = 1; cut < oldText.length; cut++) {
        if (!/^0+$/.test(oldText.slice(0, cut))) continue;
        if (oldText.slice(cut) === newText) return true;
    }
    return false;
}

function isNumberHeader(text) {
    return NUMBER_HEADER_RE.test(stripInlineMarkup(text));
}

function tableBodyRows(doc, table) {
    const rows = [];
    for (let ln = table.delim + 1; ln <= table.end; ln++) {
        const cells = rowCells(doc, ln);
        if (cells) rows.push({ lineNo: ln, cells: cells });
    }
    return rows;
}

// 自动识别表格序号列：优先表头含 序号/编号/No.；否则选择编号最集中的列。
export function detectNumberColumn(doc, table) {
    const headerCells = rowCells(doc, table.header);
    if (!headerCells) return null;

    for (let i = 0; i < headerCells.length; i++) {
        if (isNumberHeader(headerCells[i].text)) return i;
    }

    const rows = tableBodyRows(doc, table);
    if (!rows.length) return null;
    let maxCols = 0;
    for (const row of rows) maxCols = Math.max(maxCols, row.cells.length);

    let best = null;
    for (let col = 0; col < maxCols; col++) {
        let valid = 0;
        let consecutive = 0;
        let prev = null;
        for (const row of rows) {
            if (col >= row.cells.length) continue;
            const label = parseNumberLabel(row.cells[col].text);
            if (!label) continue;
            valid++;
            if (prev !== null &&
                (label.value === prev + 1 || label.value === 1)) {
                consecutive++;
            }
            prev = label.value;
        }
        const score = valid * 2 + consecutive * 3;
        if (valid >= 2 && (!best || score > best.score ||
            (score === best.score && col < best.col))) {
            best = { col: col, score: score, valid: valid };
        }
    }
    return best ? best.col : null;
}

// 按“连续编号行 + 编号重置到 1/A/一”切分当前表格的编号组。
export function getNumberGroups(doc, table, col) {
    const groups = [];
    let current = null;
    for (let ln = table.delim + 1; ln <= table.end; ln++) {
        const cells = rowCells(doc, ln);
        const label = cells && col < cells.length
            ? parseNumberLabel(cells[col].text) : null;
        if (!label) {
            current = null;
            continue;
        }
        const reset = !current || current.kind !== label.kind ||
            (label.value === 1 && current.rows.length > 0);
        if (reset) {
            current = {
                kind: label.kind,
                col: col,
                startLine: ln,
                endLine: ln,
                firstValue: label.value,
                rows: [],
            };
            groups.push(current);
        }
        current.endLine = ln;
        current.rows.push({
            lineNo: ln,
            cells: cells,
            label: label,
        });
    }
    return groups;
}

export function groupAtLine(groups, lineNo) {
    for (const g of groups) {
        if (lineNo >= g.startLine && lineNo <= g.endLine) return g;
    }
    return null;
}

// 把一段 Markdown 文本包装成与 CodeMirror Text 类似的最小 doc 接口，
// 供预览区表格工具复用同一套表格解析逻辑。
export function makeSourceDoc(text) {
    const source = String(text == null ? '' : text);
    const lines = source.split('\n');
    const offsets = [];
    let acc = 0;
    for (let i = 0; i < lines.length; i++) {
        offsets.push(acc);
        acc += lines[i].length + 1;
    }

    function line(n) {
        if (n < 1 || n > lines.length) {
            throw new RangeError('line out of range: ' + n);
        }
        const t = lines[n - 1];
        return {
            number: n,
            text: t,
            from: offsets[n - 1],
            to: offsets[n - 1] + t.length,
        };
    }

    function lineAt(pos) {
        const p = Math.max(0, Math.min(Number(pos) || 0, source.length));
        let n = 1;
        while (n < lines.length && p > offsets[n - 1] + lines[n - 1].length) {
            n++;
        }
        return line(n);
    }

    return {
        length: source.length,
        lines: lines.length,
        line: line,
        lineAt: lineAt,
    };
}

export function alignmentOf(cellText) {
    const core = (cellText || '').trim();
    const left = core.charAt(0) === ':';
    const right = core.charAt(core.length - 1) === ':';
    if (left && right) return 'center';
    if (left) return 'left';
    if (right) return 'right';
    return 'default';
}

export function buildAlignmentCell(cellText, align) {
    const m = /^(\s*)(:?)(-+)(:?)(\s*)$/.exec(cellText || '');
    const lead = m ? m[1] : ' ';
    const trail = m ? m[5] : ' ';
    let dashes = m ? m[3].length : 3;
    if (dashes < 3) dashes = 3;
    const dash = '-'.repeat(dashes);

    let core = dash;
    if (align === 'left') core = ':' + dash;
    else if (align === 'right') core = dash + ':';
    else if (align === 'center') core = ':' + dash + ':';

    return lead + core + trail;
}

export function numberColumnAtCursor(view) {
    const doc = view.state.doc;
    const pos = view.state.selection.main.head;
    const lineNo = doc.lineAt(pos).number;
    const table = findTableAt(doc, lineNo);
    if (!table || lineNo <= table.delim) return null;

    const col = detectNumberColumn(doc, table);
    if (col === null) return null;
    const cells = rowCells(doc, lineNo);
    if (!cells || col >= cells.length) return null;
    if (cellIndexAt(cells, pos) !== col) return null;
    if (!parseNumberLabel(cells[col].text)) return null;

    const groups = getNumberGroups(doc, table, col);
    const group = groupAtLine(groups, lineNo);
    if (!group) return null;

    return {
        table: table,
        col: col,
        lineNo: lineNo,
        cells: cells,
        cell: cells[col],
        groups: groups,
        group: group,
    };
}
