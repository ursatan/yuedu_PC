/**
 * `pagedSignature` 的**逐字节**等价基线（characterization，`tsx --test` 口径）。
 *
 * 为什么先钉输出串再改实现：签名是「跳过重建」的唯一判据 ——
 *  · 多算一个量 ⇒ 没变的排版本也重建（每章白量一次整章，长章节卡顿）；
 *  · 少算一个量 / 哈希漏掉标题 ⇒ 变了不重建（沿用旧切点，用户看到「翻页错位」）；
 *  · 拼串顺序或分隔符改一个字符 ⇒ 所有已缓存的签名失效（一次性全量重建），
 *    且这次改动**不会**被类型检查或挂载测试抓到。
 *
 * ⇒ 这里把「输入 → 输出字符串」整串钉死，改完实现（合一趟遍历 + `WeakMap` 记忆化）后
 *   本文件**一字不改**仍须全绿。
 *
 * 覆盖 6 组：空章 / 单段 / 2000 段 / 等长替换（「他」→「她」）/ `styleVars` 差异 /
 * 同 `paragraphs` 数组引用 + 不同 `title`。每组额外断言「同一输入连续调用 2 次返回同一串」
 * （记忆化正是拿这个前提做缓存；两次不一致就说明缓存会漂）。
 *
 * 纯函数，不碰 DOM（`measureChapterPages` 才需要排版引擎，本文件不调用它）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pagedSignature, type MeasureInput } from '../src/utils/paged-layout';

/**
 * 排版变量（与 perf 脚本同一组）。
 *
 * `VARS_STR` 是 `pagedSignature` 里 17 个键**按代码顺序**拼出来的字面量：
 * 键序 / 分隔符 / 缺省空串任何一处变了，下面每条期望串都会红。
 */
const VARS: Record<string, string> = {
  '--rd-fs': '21px',
  '--rd-lh': 'calc(1em + 12px)',
  '--rd-ls': '0.1em',
  '--rd-ps': '2px',
  '--rd-indent': '2em',
  '--rd-fw': '400',
  '--rd-pt': '6px', '--rd-pr': '16px', '--rd-pb': '6px', '--rd-pl': '16px',
  '--rd-title-fs': 'inherit',
};
const VARS_STR = '--rd-fs=21px;--rd-lh=calc(1em + 12px);--rd-ls=0.1em;--rd-ps=2px;'
  + '--rd-indent=2em;--rd-fw=400;--rd-font=;--rd-pt=6px;--rd-pr=16px;--rd-pb=6px;--rd-pl=16px;'
  + '--rd-title-fs=inherit;--rd-title-font=;--rd-title-mt=;--rd-title-mb=;--rd-title-lh=;--rd-title-display=';
/** 一个键都没给时的拼串（全空）—— 空章那组用它 */
const VARS_EMPTY = '--rd-fs=;--rd-lh=;--rd-ls=;--rd-ps=;--rd-indent=;--rd-fw=;--rd-font=;'
  + '--rd-pt=;--rd-pr=;--rd-pb=;--rd-pl=;--rd-title-fs=;--rd-title-font=;--rd-title-mt=;'
  + '--rd-title-mb=;--rd-title-lh=;--rd-title-display=';

/** 2000 段（与 perf 脚本同规模，但段短 ⇒ 单测不必为哈希等 20ms） */
const BIG = Array.from({ length: 2000 }, (_, i) => `第${i + 1}段正文。`);
/** 同一份数组引用：下面「同数组 + 不同 title」那组要复用它 */
const SHARED = ['他把书放在桌上。', '她说：好。'];

function input(over: Partial<MeasureInput>): MeasureInput {
  return {
    chapterKey: 'k-base',
    paragraphs: [],
    width: 760,
    height: 1180,
    styleVars: VARS,
    ...over,
  };
}

interface Case {
  name: string;
  input: MeasureInput;
  /** 当前实现的**完整输出串**（逐字节） */
  expect: string;
}

const CASES: Case[] = [
  {
    name: '① 空章（0 段 / 无标题 / 无排版变量）',
    input: input({ chapterKey: 'k-empty', paragraphs: [], title: null, styleVars: {} }),
    expect: `k-empty|760|1180|0|0|2166136261|0||${VARS_EMPTY}`,
  },
  {
    name: '② 单段',
    input: input({ chapterKey: 'k-one', paragraphs: ['单段。'], title: { text: '第1章' } }),
    expect: `k-one|760|1180|1|3|3398783084|3||${VARS_STR}`,
  },
  {
    name: '③ 2000 段',
    input: input({ chapterKey: 'k-2000', paragraphs: BIG, title: { text: '第 2000 章' } }),
    expect: `k-2000|760|1180|2000|16893|163707728|8||${VARS_STR}`,
  },
  {
    // 段数 / 总字数完全一样（「他」→「她」），只有 FNV 指纹能区分 ⇒ 指纹漏算就会塌成同一个签名
    name: '④ 等长替换「他」→「她」',
    input: input({ chapterKey: 'k-rep', paragraphs: ['他说：你好。'], title: { text: '第2章' } }),
    expect: `k-rep|760|1180|1|6|4143674368|3||${VARS_STR}`,
  },
  {
    name: '⑤ styleVars 差异（只改 `--rd-fs`）',
    input: input({
      chapterKey: 'k-rep',
      paragraphs: ['他说：你好。'],
      title: { text: '第2章' },
      styleVars: { ...VARS, '--rd-fs': '22px' },
    }),
    expect: `k-rep|760|1180|1|6|4143674368|3||${VARS_STR.replace('--rd-fs=21px', '--rd-fs=22px')}`,
  },
  {
    // 同一份数组引用 + 不同标题：记忆化若只按数组引用命中的话，这一组会塌
    name: '⑥ 同数组 + 不同 title',
    input: input({ chapterKey: 'k-shared', paragraphs: SHARED, title: { text: '第3章 乙' } }),
    expect: `k-shared|760|1180|2|13|4242144444|5||${VARS_STR}`,
  },
];

for (const c of CASES) {
  test(`pagedSignature 逐字节：${c.name}`, () => {
    const got = pagedSignature(c.input);
    assert.equal(got, c.expect);
    // 记忆化的前提：同一输入连调两次必须同串（否则缓存就是错的上游）
    assert.equal(pagedSignature(c.input), got, '同一输入连续调用 2 次必须返回相同字符串');
  });
}

test('跨组判据：等长替换 / styleVars / title 都必须产生不同签名', () => {
  const he = pagedSignature(input({ chapterKey: 'k-rep', paragraphs: ['他说：你好。'], title: { text: '第2章' } }));
  const ta = pagedSignature(input({ chapterKey: 'k-rep', paragraphs: ['她说：你好。'], title: { text: '第2章' } }));
  assert.equal(he.length, ta.length, '前提：两组总字数相同（等长替换）');
  assert.notEqual(he, ta, '等长替换必须被文本指纹区分');

  const fs22 = pagedSignature(input({
    chapterKey: 'k-rep',
    paragraphs: ['他说：你好。'],
    title: { text: '第2章' },
    styleVars: { ...VARS, '--rd-fs': '22px' },
  }));
  assert.notEqual(fs22, he, '排版变量（字号）变了必须重建');

  const a = pagedSignature(input({ chapterKey: 'k-shared', paragraphs: SHARED, title: { text: '第3章 甲' } }));
  const b = pagedSignature(input({ chapterKey: 'k-shared', paragraphs: SHARED, title: { text: '第3章 乙' } }));
  assert.notEqual(a, b, '同 paragraphs 数组引用 + 不同 title ⇒ 签名必须不同');
});
