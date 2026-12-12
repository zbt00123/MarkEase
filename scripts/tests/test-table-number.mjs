// MarkEase 表格序号解析单元测试（v2.2.2）
//
// 直接 import web/js/table-model.js（纯函数，无 DOM 依赖），
// 验证带前缀 / 后缀的序号识别、列检测和分组。
//
// 用法：node scripts/tests/test-table-number.mjs
//
// 无第三方依赖，退出码 0 表示全部通过。

import assert from 'node:assert/strict';
import {
    parseNumberLabel,
    formatNumberLabel,
    numberAffixKey,
    detectNumberColumn,
    getNumberGroups,
    mergeRestoreGroup,
    numberWidthAfterEdit,
    makeSourceDoc,
    findTableAt,
} from '../../web/js/table-model.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  ok   ' + name);
    } catch (e) {
        failed++;
        console.error('  FAIL ' + name);
        console.error('       ' + (e && e.message ? e.message : e));
    }
}

function label(text) {
    return parseNumberLabel(text);
}

console.log('\n[1] 纯序号（2.2.1 行为不回退）');
test('1 / 01 / 08', () => {
    assert.equal(label('1').value, 1);
    assert.equal(label('1').kind, 'arabic');
    assert.equal(label('01').value, 1);
    assert.equal(label('01').width, 2);
    assert.equal(label('08').value, 8);
});
test('1. / 1) / 1、 后缀', () => {
    assert.equal(label('1.').suffix, '.');
    assert.equal(label('1)').suffix, ')');
    assert.equal(label('1、').suffix, '、');
});
test('字母序号 A / AB / a', () => {
    assert.equal(label('A').kind, 'alpha');
    assert.equal(label('A').value, 1);
    assert.equal(label('AB').value, 28);
    assert.equal(label('a').lowerCase, true);
});
test('中文序号 一 / 十二 / 23', () => {
    assert.equal(label('一').kind, 'chinese');
    assert.equal(label('一').value, 1);
    assert.equal(label('十二').value, 12);
    assert.equal(label('23').kind, 'arabic');
});
test('空格与 ** 包裹保留', () => {
    const l = label(' **7** ');
    assert.equal(l.value, 7);
    assert.equal(formatNumberLabel(l, 8), ' **8** ');
    const l2 = label('  03 ');
    assert.equal(formatNumberLabel(l2, 4), '  04 ');
});
test('非序号文本不识别', () => {
    for (const t of ['', ' ', '总计', '2026-12-12', 'v2.2.1', 'a b',
        '3.14', '1/2', '100%', '1-1', 'Type A', '维生素 C']) {
        assert.equal(label(t), null, 'should not parse: ' + JSON.stringify(t));
    }
});

console.log('\n[2] 带前缀的序号（本次新增）');
test('P0 / P1 / P6（0 起点）', () => {
    const l = label('P0');
    assert.ok(l, 'P0 should parse');
    assert.equal(l.kind, 'arabic');
    assert.equal(l.value, 0);
    assert.equal(l.prefix, 'P');
    assert.equal(l.suffix, '');
    assert.equal(formatNumberLabel(l, 3), 'P3');
    assert.equal(label('P6').value, 6);
});
test('P0 前后空格保留', () => {
    const l = label(' P0 ');
    assert.equal(formatNumberLabel(l, 2), ' P2 ');
});
test('P01 补零', () => {
    const l = label('P01');
    assert.equal(l.value, 1);
    assert.equal(l.width, 2);
    assert.equal(formatNumberLabel(l, 3), 'P03');
});
test('Step 2 / No.3 / #4 / (5)', () => {
    assert.equal(label('Step 2').value, 2);
    assert.equal(label('Step 2').prefix.trim(), 'Step');
    assert.equal(label('No.3').value, 3);
    assert.equal(label('No.3').prefix, 'No.');
    assert.equal(label('#4').value, 4);
    assert.equal(label('# 4').value, 4);
    assert.equal(label('(5)').value, 5);
    assert.equal(label('(5)').prefix, '(');
    assert.equal(label('(5)').suffix, ')');
});
test('中文前缀 第1条 / 第三章', () => {
    const a = label('第1条');
    assert.ok(a);
    assert.equal(a.value, 1);
    assert.equal(a.prefix, '第');
    assert.equal(a.suffix, '条');
    assert.equal(formatNumberLabel(a, 4), '第4条');
    const b = label('第三章');
    assert.equal(b.kind, 'chinese');
    assert.equal(b.value, 3);
    assert.equal(b.prefix, '第');
    assert.equal(b.suffix, '章');
});
test('阶段2 / 版本3', () => {
    assert.equal(label('阶段2').prefix.trim(), '阶段');
    assert.equal(label('阶段2').value, 2);
    assert.equal(label('版本3').prefix.trim(), '版本');
    assert.equal(label('版本3').value, 3);
});
test('字母前缀大小写与多位', () => {
    assert.equal(label('A1').value, 1);
    assert.equal(label('A1').prefix, 'A');
    assert.equal(label('Q12').value, 12);
    assert.equal(label('P0').kind, label('P2').kind);
});
test('前缀序号不会把日期/版本号误判', () => {
    for (const t of ['2026-12-12', 'v2.2.1', '1/2', '100%', '3.14',
        'P0阶段', 'P0-1', '第1条第2款']) {
        assert.equal(label(t), null, 'should not parse: ' + JSON.stringify(t));
    }
});

console.log('\n[3] 带后缀的序号');
test('1号 / 2项 / 3章 / 1st / 2nd', () => {
    assert.equal(label('1号').suffix, '号');
    assert.equal(label('1号').value, 1);
    assert.equal(label('2项').value, 2);
    assert.equal(label('3章').suffix, '章');
    assert.equal(label('1st').suffix.toLowerCase(), 'st');
    assert.equal(label('2nd').value, 2);
});
test('1号 往返格式化', () => {
    const l = label('1号');
    assert.equal(formatNumberLabel(l, 9), '9号');
});

console.log('\n[4] 前缀指纹（分组用）');
test('同写法同指纹', () => {
    assert.equal(numberAffixKey(label('P0')), numberAffixKey(label('P9')));
    assert.equal(numberAffixKey(label('第1条')), numberAffixKey(label('第9条')));
});
test('不同写法不同指纹', () => {
    assert.notEqual(numberAffixKey(label('P0')), numberAffixKey(label('Q0')));
    assert.notEqual(numberAffixKey(label('P0')), numberAffixKey(label('0')));
});

// ---------------- 表格级测试 ----------------
function tableDoc(lines) {
    return makeSourceDoc(lines.join('\n'));
}

function detect(lines) {
    const doc = tableDoc(lines);
    const table = findTableAt(doc, 1);
    if (!table) throw new Error('table not found');
    return { doc, table, col: detectNumberColumn(doc, table) };
}

console.log('\n[5] 序号列识别（有规律内容）');
test('P0~P6 表（表头为“阶段”）', () => {
    const { col } = detect([
        '| 阶段 | 内容 | 产出 |',
        '|---|---|---|',
        '| P0 | 需求确认 | 本文档 v1.0 |',
        '| P1 | 核心逻辑 | 可在 ESTK 中跑通 |',
        '| P2 | 异常处理 | 稳定版逻辑 |',
        '| P3 | UI 搭建 | 可交互窗口 |',
        '| P4 | 三种绑定模式 | 全功能 |',
        '| P5 | 参数记忆 | 体验优化 |',
        '| P6 | 多版本测试 | 发布版 |',
    ]);
    assert.equal(col, 0);
});
test('序号列不连续时不当序号列', () => {
    const { col } = detect([
        '| 代号 | 说明 |',
        '|---|---|',
        '| UTF8 | 编码甲 |',
        '| UTF16 | 编码乙 |',
    ]);
    assert.equal(col, null);
});
test('带后缀 1号~3号', () => {
    const { col } = detect([
        '| 名称 | 备注 |',
        '|---|---|',
        '| 1号 | 甲 |',
        '| 2号 | 乙 |',
        '| 3号 | 丙 |',
    ]);
    assert.equal(col, 0);
});
test('表头“序号”时即使不规则也识别该列', () => {
    const { col } = detect([
        '| 序号 | 内容 |',
        '|---|---|',
        '| P0 | 甲 |',
        '| P7 | 乙 |',
    ]);
    assert.equal(col, 0);
});
test('纯数字列仍然可识别', () => {
    const { col } = detect([
        '| 步骤 | 内容 |',
        '|---|---|',
        '| 1 | 甲 |',
        '| 2 | 乙 |',
        '| 3 | 丙 |',
    ]);
    assert.equal(col, 0);
});
test('字母序号列仍然可识别', () => {
    const { col } = detect([
        '| 项 | 内容 |',
        '|---|---|',
        '| A | 甲 |',
        '| B | 乙 |',
        '| C | 丙 |',
    ]);
    assert.equal(col, 0);
});

console.log('\n[6] 分组与续号');
test('P0~P6 同属一组，起点为 0', () => {
    const { doc, table, col } = detect([
        '| 阶段 | 内容 |',
        '|---|---|',
        '| P0 | 甲 |',
        '| P1 | 乙 |',
        '| P2 | 丙 |',
        '| P3 | 丁 |',
    ]);
    const groups = getNumberGroups(doc, table, col);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].firstValue, 0);
    assert.equal(groups[0].rows.length, 4);
});
test('两组 P0 开头能正确切分', () => {
    const { doc, table, col } = detect([
        '| 阶段 | 内容 |',
        '|---|---|',
        '| P0 | 甲 |',
        '| P1 | 乙 |',
        '| P0 | 丙 |',
        '| P1 | 丁 |',
    ]);
    const groups = getNumberGroups(doc, table, col);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].firstValue, 0);
    assert.equal(groups[1].firstValue, 0);
});
test('前后缀不同视为不同组', () => {
    const { doc, table, col } = detect([
        '| 阶段 | 内容 |',
        '|---|---|',
        '| P1 | 甲 |',
        '| P2 | 乙 |',
        '| Q3 | 丙 |',
        '| Q4 | 丁 |',
    ]);
    const groups = getNumberGroups(doc, table, 0);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].affixKey.indexOf('P'), 0);
    assert.equal(groups[1].affixKey.indexOf('Q'), 0);
});

console.log('\n[7] 序号列单元格续号（P0 组内 +1）');
test('P0 组按 P 前缀续号', () => {
    const { doc, table, col } = detect([
        '| 阶段 | 内容 |',
        '|---|---|',
        '| P0 | 甲 |',
        '| P1 | 乙 |',
        '| P2 | 丙 |',
    ]);
    const groups = getNumberGroups(doc, table, col);
    const g = groups[0];
    const out = g.rows.map((r, i) =>
        formatNumberLabel(r.label, g.firstValue + i, 0).trim());
    assert.deepEqual(out, ['P0', 'P1', 'P2']);
});

console.log('\n[8] 手动编号后恢复自动编号（v2.2.2）');
test('首行 P2 + 后续 P1/P2/P3 → 合并成一块并从 P2 重排', () => {
    const { doc, table, col } = detect([
        '| 阶段 | 内容 |',
        '|---|---|',
        '| P2 | 甲 |',
        '| P1 | 乙 |',
        '| P2 | 丙 |',
        '| P3 | 丁 |',
    ]);
    const groups = getNumberGroups(doc, table, col);
    assert.equal(groups.length, 2);
    const merged = mergeRestoreGroup(groups, groups[0]);
    assert.notEqual(merged, groups[0]);
    assert.equal(merged.rows.length, 4);
    assert.equal(merged.firstValue, 2);
    assert.equal(merged.startLine, 3);
    assert.equal(merged.endLine, 6);
    const out = merged.rows.map((r, i) =>
        formatNumberLabel(r.label, merged.firstValue + i, 0).trim());
    assert.deepEqual(out, ['P2', 'P3', 'P4', 'P5']);
});
test('正常的多组编号不会被合并', () => {
    const { doc, table, col } = detect([
        '| 序号 | 内容 |',
        '|---|---|',
        '| P1 | 甲 |',
        '| P2 | 乙 |',
        '| P1 | 丙 |',
        '| P2 | 丁 |',
    ]);
    const groups = getNumberGroups(doc, table, col);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].rows.length, 2);
    assert.equal(mergeRestoreGroup(groups, groups[0]), groups[0]);
    assert.equal(mergeRestoreGroup(groups, groups[1]), groups[1]);
});
test('单击组后面没有紧邻组时不合并', () => {
    const { doc, table, col } = detect([
        '| 序号 | 内容 |',
        '|---|---|',
        '| P2 | 甲 |',
        '| 说明 | 乙 |',
        '| P1 | 丙 |',
    ]);
    const groups = getNumberGroups(doc, table, col);
    assert.equal(groups.length, 2);
    const merged = mergeRestoreGroup(groups, groups[0]);
    assert.equal(merged.rows.length, 1);
});
test('下一组起始值更大时不合并（不是“回落”造成的分组）', () => {
    const g1 = {
        kind: 'arabic', affixKey: 'P\u0000', col: 0,
        startLine: 3, endLine: 3, firstValue: 2,
        rows: [{ lineNo: 3, label: parseNumberLabel('P2') }],
    };
    const g2 = {
        kind: 'arabic', affixKey: 'P\u0000', col: 0,
        startLine: 4, endLine: 4, firstValue: 5,
        rows: [{ lineNo: 4, label: parseNumberLabel('P5') }],
    };
    assert.equal(mergeRestoreGroup([g1, g2], g1), g1);
});

console.log('\n[9] 修改序号后的补零位数（v2.2.2）');
function fakeGroup(firstCore) {
    return {
        rows: [
            { label: parseNumberLabel(firstCore) },
            { label: parseNumberLabel(firstCore) },
        ],
    };
}
test('组首 10 → 0：按新位数续号（不会再出现 P01）', () => {
    const group = fakeGroup('P10');
    const oldLabel = parseNumberLabel('P10');
    const newLabel = parseNumberLabel('P0');
    const w = numberWidthAfterEdit(group, 0, oldLabel, newLabel);
    assert.equal(w, 1);
    assert.equal(formatNumberLabel(parseNumberLabel('P11'), 1, w).trim(), 'P1');
    assert.equal(formatNumberLabel(parseNumberLabel('P12'), 2, w).trim(), 'P2');
});
test('组首 0 → 10：使用两位', () => {
    const group = fakeGroup('P0');
    const w = numberWidthAfterEdit(group, 0,
        parseNumberLabel('P0'), parseNumberLabel('P10'));
    assert.equal(w, 2);
    assert.equal(formatNumberLabel(parseNumberLabel('P1'), 11, w).trim(), 'P11');
});
test('补零组 08 → 7：保留两位（文档约定 07）', () => {
    const group = fakeGroup('08');
    const w = numberWidthAfterEdit(group, 0,
        parseNumberLabel('08'), parseNumberLabel('7'));
    assert.equal(w, 2);
    assert.equal(formatNumberLabel(parseNumberLabel('09'), 8, w).trim(), '08');
});
test('只删前导 0（08 → 8）：用一位', () => {
    const group = fakeGroup('08');
    const w = numberWidthAfterEdit(group, 0,
        parseNumberLabel('08'), parseNumberLabel('8'));
    assert.equal(w, 1);
    assert.equal(formatNumberLabel(parseNumberLabel('09'), 9, w).trim(), '9');
});
test('非组首修改仍保留原宽度', () => {
    const group = fakeGroup('10');
    const w = numberWidthAfterEdit(group, 1,
        parseNumberLabel('11'), parseNumberLabel('5'));
    assert.equal(w, 2);
    assert.equal(formatNumberLabel(parseNumberLabel('12'), 6, w).trim(), '06');
});

console.log('\n----------------------------------------');
console.log('通过 ' + passed + ' 项，失败 ' + failed + ' 项');
if (failed > 0) process.exit(1);
