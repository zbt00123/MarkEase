// ============================================================
//  MarkEase 表格模型（v2.2.2）
//  - 表格定位、单元格定位
//  - 序号列识别 / 编号格式解析 / 分组
//  - ★ v2.2.2：支持带前缀 / 后缀的序号（P0、第1条、1号、(3)、1st），
//    并要求“整列写法一致 + 连续递增”才识别为序号列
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

// ---------------- 序号格式 ----------------

// 序号主体：阿拉伯数字 / 字母 / 中文数字
const NUMBER_CORE_RE = '[0-9]{1,9}|[A-Za-z]{1,6}|[零〇一二两三四五六七八九十百千]{1,8}';

// 带前缀时，主体只接受数字 / 中文数字：
// “Type A”“维生素 C”这类“单词 + 单字母”的文本不应被当成序号。
const NUMBER_CORE_NUMERIC_RE =
    '[0-9]{1,9}|[零〇一二两三四五六七八九十百千]{1,8}';

// 合法序号前缀：字母前缀（P / Step / No.）、中文序号词（第 / 阶段 …）、
// 符号（# / §）、左括号。
// ★ v2.2.2：前缀里不允许出现数字，避免把日期（2026-12-12）、版本号
//   （v2.2.1）之类的内容误当成“带前缀的序号”。
const NUMBER_PREFIX_RE =
    '(?:第|阶段|步骤|批次|序号|编号|版本|[A-Za-z]{1,6}[.．\\-_/#]?)(?:[ \\t]*)' +
    '|[#§](?:[ \\t]*)' +
    '|[(\[（【](?:[ \\t]*)';

// 合法序号后缀：右括号、分隔符、中文量词、英文序数词尾（1st / 2nd / 3rd / 4th）
const NUMBER_SUFFIX_RE =
    '[)）\\]】.．、,，:：号条项章节步骤款个组期版次篇卷]' +
    '|[sS][tT]|[nN][dD]|[rR][dD]|[tT][hH]';

// 纯序号：1 / 01 / A / 一 / 1. / 1、/ 1)
const PLAIN_NUMBER_RE = new RegExp(
    '^(\\s*)(\\*\\*|__)?(\\s*)(' + NUMBER_CORE_RE + ')' +
    '([.)、]?)(\\s*)(\\*\\*|__)?(\\s*)$');

// 带前缀（可再带后缀）：P0 / Step 2 / 第1条 / No.3 / #4 / (5)
const PREFIXED_NUMBER_RE = new RegExp(
    '^(\\s*)(\\*\\*|__)?(\\s*)(' + NUMBER_PREFIX_RE + ')(' +
    NUMBER_CORE_NUMERIC_RE + ')((?:' + NUMBER_SUFFIX_RE + ')?)' +
    '(\\s*)(\\*\\*|__)?(\\s*)$');

// 只带后缀：1号 / 第一条 / 1st
const SUFFIXED_NUMBER_RE = new RegExp(
    '^(\\s*)(\\*\\*|__)?(\\s*)(' + NUMBER_CORE_RE + ')' +
    '((?:' + NUMBER_SUFFIX_RE + '))' +
    '(\\s*)(\\*\\*|__)?(\\s*)$');

function buildNumberLabel(raw, core, prefix, suffix, tail, allowZero) {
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

    if (!Number.isFinite(value)) return null;
    // 阿拉伯数字允许 0（P0、P1… 这类从 0 开始的分阶段序号），
    // 其余格式仍然从 1 开始；中文数字没有 0。
    if (kind === 'chinese' ? value < 1 : value < (allowZero ? 0 : 1)) {
        return null;
    }

    return {
        raw: raw,
        prefix: prefix,
        suffix: suffix,
        tail: tail,
        core: core,
        kind: kind,
        value: value,
        width: width,
        lowerCase: lowerCase,
    };
}

// 解析单元格中的序号文本；保留前后空格、** / __ 包裹和 1./1、/1) 后缀。
// ★ v2.2.2：新增“前缀 / 后缀”序号识别（P0、Step 2、第1条、1号、(3)、1st）。
export function parseNumberLabel(text) {
    const raw = String(text == null ? '' : text);

    // 1) 纯序号（保持 v2.2.1 及以前的行为完全不变）
    let m = PLAIN_NUMBER_RE.exec(raw);
    if (m) {
        if ((m[2] || m[7]) && m[2] !== m[7]) return null;
        return buildNumberLabel(raw, m[4],
            m[1] + (m[2] || '') + m[3], m[5] || '',
            m[6] + (m[7] || '') + m[8], false);
    }

    // 2) 带前缀（可带后缀）
    m = PREFIXED_NUMBER_RE.exec(raw);
    if (m) {
        if ((m[2] || m[8]) && m[2] !== m[8]) return null;
        return buildNumberLabel(raw, m[5],
            m[1] + (m[2] || '') + m[3] + m[4], m[6] || '',
            m[7] + (m[8] || '') + m[9], true);
    }

    // 3) 只有后缀
    m = SUFFIXED_NUMBER_RE.exec(raw);
    if (m) {
        if ((m[2] || m[7]) && m[2] !== m[7]) return null;
        return buildNumberLabel(raw, m[4],
            m[1] + (m[2] || '') + m[3], m[5] || '',
            m[6] + (m[7] || '') + m[8], false);
    }

    return null;
}

// 序号前后缀指纹：用于判断一列序号是否属于同一种写法，
// 以及“前后缀相同 + 连续递增”才算有规律内容。
export function numberAffixKey(label) {
    if (!label) return '';
    const prefix = String(label.prefix || '')
        .replace(/[*_]/g, '')
        .trim();
    return prefix + '\u0000' + String(label.suffix || '');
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

// ★ v2.2.2：修改某个序号后，后续行应该用几位数续号。
//  - 只删除了前导 0（08 → 8）：按新值的位数；
//  - 修改的是组内第一行，且原组首不是补零写法（10 → 0）：按新值的位数，
//    避免把 P0 续成 P01；
//  - 其他情况保留原组的补零宽度（08 → 7 仍为 07）。
export function numberWidthAfterEdit(group, index, oldLabel, newLabel) {
    const oldFirst = group && group.rows && group.rows[0] &&
        group.rows[0].label ? group.rows[0].label : null;
    const oldFirstCore = oldFirst ? oldFirst.core
        : (oldLabel ? oldLabel.core : '');
    if (isLeadingZeroDeletion(oldLabel && oldLabel.core,
        newLabel && newLabel.core)) {
        return newLabel.width;
    }
    if (index === 0 && !/^0\d/.test(String(oldFirstCore || ''))) {
        return newLabel.width;
    }
    const baseWidth = oldFirst && oldFirst.kind === 'arabic'
        ? oldFirst.width : 0;
    return Math.max(baseWidth, newLabel.width || 0);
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
        const affixKeys = new Set();
        let hasAffix = false;
        let allAlpha = true;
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
            const key = numberAffixKey(label);
            affixKeys.add(key);
            if (key !== '\u0000') hasAffix = true;
            if (label.kind !== 'alpha') allAlpha = false;
        }

        // ★ v2.2.2：带前后缀的序号必须“整列写法一致 + 存在连续递增”，
        //   才算有规律内容；否则普通的“P0”“UTF8”之类单元格会被误判成序号列。
        if (hasAffix && (affixKeys.size !== 1 || consecutive < 1)) continue;
        // 纯字母列同理：Total / Count 这类单词虽然能被解析成字母序号，
        // 但没有连续递增就不是序号列。
        if (!hasAffix && allAlpha && valid >= 2 && consecutive < 1) continue;

        const score = valid * 2 + consecutive * 3;
        if (valid >= 2 && (!best || score > best.score ||
            (score === best.score && col < best.col))) {
            best = { col: col, score: score, valid: valid };
        }
    }
    return best ? best.col : null;
}

// 按“连续编号行 + 编号重置到起始值（1/A/一 或 P0 这类 0 起点）”切分编号组。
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
        const affixKey = numberAffixKey(label);
        const prevValue = current && current.rows.length
            ? current.rows[current.rows.length - 1].label.value : null;
        // 编号“重新开始”只发生在数值回退到起始值（1 / A / 一，或 P0 这类 0 起点）时。
        // ★ v2.2.2：要求同时出现数值回退，避免用户把 P0 改成 P1 后
        //   下一行原本就是 P1，被误判成新的一组而停止续号。
        const restart = current && current.rows.length > 0 &&
            prevValue !== null && label.value < prevValue &&
            (label.value === current.firstValue || label.value === 1);
        const reset = !current || current.kind !== label.kind ||
            current.affixKey !== affixKey || restart;
        if (reset) {
            current = {
                kind: label.kind,
                affixKey: affixKey,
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

// ★ v2.2.2：计算“恢复自动编号”时的实际编号块。
//
// 手动编号时把首行序号改成更大的值（例如 P0 → P2），整列会变成
// P2、P1、P2、P3…。按“数值回落到起始值”分组时，首行会单独成为一组，
// 于是点「自动编号」只重排这一行，不会继续往下编号。
//
// 处理：如果当前组只有一行、且紧邻的下一个组与它同格式、并且下一组
// 起始值比当前行小（典型的“回落造成的假分组”），就把它们并回一块，
// 从当前行的值开始重新编号。真正的多组编号（前一组有多行）不会被合并。
export function mergeRestoreGroup(groups, group) {
    if (!groups || !group || !group.rows || group.rows.length !== 1) {
        return group;
    }
    const gi = groups.indexOf(group);
    if (gi < 0) return group;
    const next = groups[gi + 1];
    if (!next || !next.rows || !next.rows.length) return group;
    if (next.startLine !== group.endLine + 1) return group;
    if (next.kind !== group.kind || next.affixKey !== group.affixKey) {
        return group;
    }
    const first = group.rows[0];
    const nextFirst = next.rows[0];
    if (!first || !nextFirst) return group;
    if (nextFirst.label.value >= first.label.value) return group;

    return {
        kind: group.kind,
        affixKey: group.affixKey,
        col: group.col,
        startLine: group.startLine,
        endLine: next.endLine,
        firstValue: group.firstValue,
        rows: group.rows.concat(next.rows),
    };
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
