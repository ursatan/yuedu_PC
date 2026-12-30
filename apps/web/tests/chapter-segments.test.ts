/**
 * 第 7 组「渲染分段」的数据级基线（`composables/useReaderHighlightRender.ts`）。
 *
 * ## 与 `tests/mount/reader-segments.mount.ts` 的分工
 * 挂载用例锁的是**渲染出来的 DOM**（搬移前后的等价性）；本文件锁的是**数据**：
 *  · `hlLayout` 的整章坐标（`text` / `starts` / `lengths`）；
 *  · `hlSegments` 每片的 `text` + `hl` + **`at`（段内偏移）** —— 这个字段不上 DOM，
 *    但「点哪一段删哪一条」与分页裁切全靠它；
 *  · `buildChunkView`（`RenderChunk`）的**页内裁一刀**：跨页高亮两边各显示自己那一截。
 *
 * 用同一套固定章节 + 固定高亮（与挂载用例同一份 fixture 形状），任何一位偏移错都会红。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ref } from 'vue';

import { useReaderHighlightRender } from '../src/composables/useReaderHighlightRender';
import type { useReaderStore } from '../src/stores/reader';

/** 固定章节（三段 9 / 5 / 3 字；分隔符 `\n` 占 1 字） */
const PARAS = ['山川异域，风月同天', '第二段文字', '第三段'];

function hl(over: { time: number; chapterPos: number; chapterPosEnd: number; bookText: string; style?: string }) {
  return {
    bookName: '测试书',
    bookAuthor: '',
    chapterIndex: 0,
    layoutTitleLength: 0,
    chapterName: '第一章',
    note: '',
    style: '',
    ...over,
  };
}

const HIGHLIGHTS = [
  hl({ time: 1, chapterPos: 0, chapterPosEnd: 2, bookText: '山川' }),
  hl({ time: 2, chapterPos: 2, chapterPosEnd: 4, bookText: '异域' }),
  hl({ time: 3, chapterPos: 4, chapterPosEnd: 6, bookText: '，风' }),
  hl({ time: 4, chapterPos: 7, chapterPosEnd: 12, bookText: '同天\n第二' }),
  hl({ time: 5, chapterPos: 16, chapterPosEnd: 18, bookText: '第三', style: '{"fill":"#123456"}' }),
];

/** 造一份「只含本组用到的字段」的 reader store 替身 */
function fakeReader(highlights: typeof HIGHLIGHTS) {
  return {
    displayParagraphs: [...PARAS],
    currentChapterHighlights: highlights,
  } as unknown as ReturnType<typeof useReaderStore>;
}

function setup(highlights: typeof HIGHLIGHTS, flash: [number, number] | null = null) {
  return useReaderHighlightRender({
    r: fakeReader(highlights),
    flashRange: ref(flash),
    // 规则命中留空（规则链路由 `#262` 自己的用例锁；本文件只锁分段与裁切）
    ruleMatches: () => [],
    ruleStyleById: () => new Map(),
  });
}

test('hlLayout：整章坐标 = 段落 join `\\n`，starts/lengths 与段首对齐', () => {
  const { hlLayout } = setup(HIGHLIGHTS);
  assert.deepEqual(hlLayout.value, {
    text: '山川异域，风月同天\n第二段文字\n第三段',
    starts: [0, 10, 16],
    lengths: [9, 5, 3],
  });
});

test('hlSegments：每片的 text + hl + at（段内偏移）；相接区间不并段、跨段各切自己那一截', () => {
  const { hlSegments } = setup(HIGHLIGHTS);
  const snap = hlSegments.value.map((s) => ({
    para: s.para,
    plain: s.plain,
    items: s.items.map((i) => ({ text: i.text, hl: i.hl, at: i.at })),
  }));
  assert.deepEqual(snap, [
    {
      para: 0,
      plain: null,
      items: [
        { text: '山川', hl: true, at: 0 },
        { text: '异域', hl: true, at: 2 },
        { text: '，风', hl: true, at: 4 },
        { text: '月', hl: false, at: 6 },
        { text: '同天', hl: true, at: 7 },
      ],
    },
    {
      para: 1,
      plain: null,
      items: [
        { text: '第二', hl: true, at: 0 },
        { text: '段文字', hl: false, at: 2 },
      ],
    },
    {
      para: 2,
      plain: null,
      items: [
        { text: '第三', hl: true, at: 0 },
        { text: '段', hl: false, at: 2 },
      ],
    },
  ]);
});

test('hlSegments：没有高亮的段 ⇒ plain 直接给整段文本（items 只有一片且不标 hl）', () => {
  const { hlSegments } = setup([]);
  assert.deepEqual(hlSegments.value.map((s) => ({ para: s.para, plain: s.plain })), [
    { para: 0, plain: PARAS[0] },
    { para: 1, plain: PARAS[1] },
    { para: 2, plain: PARAS[2] },
  ]);
});

test('hlSegments：`flashRange`（搜索落点）与高亮走同一套分段，且只有命中片 `flash=true`', () => {
  // 闪标落在「月」(6~7)：这一段本来没有高亮，闪标把它也切进同一套分段里
  const { hlSegments } = setup(HIGHLIGHTS, [6, 7]);
  const p0 = hlSegments.value[0]!;
  assert.deepEqual(
    p0.items.map((i) => ({ text: i.text, hl: i.hl, at: i.at, flash: i.flash })),
    [
      { text: '山川', hl: true, at: 0, flash: false },
      { text: '异域', hl: true, at: 2, flash: false },
      { text: '，风', hl: true, at: 4, flash: false },
      { text: '月', hl: true, at: 6, flash: true },
      { text: '同天', hl: true, at: 7, flash: false },
    ],
  );
  // 闪标片没有手工高亮可归属（`h` 恒 null）⇒ 样式留给规则命中，动作栏也不会挂上去
  assert.equal(p0.items[3]!.h, null);
});

test('buildChunkView：跨页高亮两边各显示自己那一截（文字不重复、`at` 用页内坐标）', () => {
  const { buildChunkView } = setup(HIGHLIGHTS);
  // 第 0 段 5~9：`，风` 只剩「风」、`月` 完整、`同天` 完整
  const mid = buildChunkView({ para: 0, start: 5, end: 9, cont: true });
  assert.deepEqual(mid, {
    key: '0:5-9',
    title: false,
    para: 0,
    start: 5,
    end: 9,
    cont: true,
    paraEnd: true, // end >= 段长(9) ⇒ 这是本段最后一截（段末气泡挂它后面）
    plain: null,
    items: [
      { text: '风', hl: true, at: 5, h: HIGHLIGHTS[2], st: mid.items!.find((i) => i.at === 5)!.st, flash: false },
      { text: '月', hl: false, at: 6, h: null, st: null, flash: false },
      { text: '同天', hl: true, at: 7, h: HIGHLIGHTS[3], st: mid.items!.find((i) => i.at === 7)!.st, flash: false },
    ],
  });
  // 前半页：`山川`/`异域` 完整，`，风` 只剩「，」
  const head = buildChunkView({ para: 0, start: 0, end: 5, cont: false });
  assert.deepEqual(
    head.items!.map((i) => ({ text: i.text, at: i.at, hl: i.hl })),
    [
      { text: '山川', at: 0, hl: true },
      { text: '异域', at: 2, hl: true },
      { text: '，', at: 4, hl: true },
    ],
  );
  assert.equal(head.paraEnd, false);
});

test('buildChunkView：标题块 / 空段 / 没有高亮的段（plain 按页内区间裁）', () => {
  const withHl = setup(HIGHLIGHTS);
  assert.deepEqual(withHl.buildChunkView({ para: -1, start: 0, end: 0, cont: false }), {
    key: 't',
    title: true,
    para: -1,
    start: 0,
    end: 0,
    cont: false,
    plain: null,
    items: null,
    paraEnd: true,
  });
  // 段号越界（page 表里不该出现，但契约给确定值：空 plain，不抛）
  assert.deepEqual(withHl.buildChunkView({ para: 9, start: 0, end: 3, cont: false }), {
    key: '9:0-3',
    title: false,
    para: 9,
    start: 0,
    end: 3,
    cont: false,
    paraEnd: true,
    plain: '',
    items: null,
  });

  const plainOnly = setup([]);
  assert.equal(plainOnly.buildChunkView({ para: 1, start: 1, end: 4, cont: false }).plain, '二段文');
});
