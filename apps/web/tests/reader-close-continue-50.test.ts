/**
 * R50 回归锁（用户 2026-12-21 实测）：
 * 「书架卡片 → 阅读界面 → 点关闭回详情」后，按钮退回「开始阅读」、目录也不高亮当前章；
 * 而「书架卡片的『详情』按钮」进同一条链是正常的。
 *
 * 根因：回详情走 `reset()`（`ReaderOverlay.closeTopLayer`），它把 `lastReadIdx` 清成 -1，
 * 而重算只发生在**详情重新加载**时（`syncLastReadIdx`）。进度事实在书架记录里，
 * 与正文状态无关 ⇒ `reset()` 只要详情/目录还在，就必须重算一次。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { useReaderStore, itemKey } from '../src/stores/reader';

/** Node 测试环境没有 localStorage ⇒ 最小替身（与 `reader-mode-726.test.ts` 同形） */
function stubStorage(): void {
  const map = new Map<string, string>();
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

const CH = [
  { title: '第一章', url: 'c1', payload: { chapterUrl: 'c1' } },
  { title: '第二章', url: 'c2', payload: { chapterUrl: 'c2' } },
];

function setup(): { r: ReturnType<typeof useReaderStore>; key: string } {
  stubStorage();
  setActivePinia(createPinia());
  const r = useReaderStore();
  const payload = { bookUrl: 'b1' };
  r.sourceId = 's1';
  r.it0 = { title: '测试书', payload } as never;
  r.detail = { title: '测试书', author: '作者', kind: 'book', chapters: CH } as never;
  const key = itemKey('s1', payload);
  r.shelf = [{ key, sourceId: 's1', payload, title: '测试书', lastChapter: CH[1], lastIdx: 1 }] as never;
  return { r, key };
}

test('回详情（reset）后仍能「继续阅读」：lastReadIdx 从书架记录恢复', () => {
  const { r } = setup();
  // 模拟「正在读第二章」
  r.chapter = { title: '第二章', paragraphs: ['x'] } as never;
  r.chapterIdx = 1;
  r.lastReadIdx = 1;

  r.reset();

  assert.equal(r.chapter, null, '正文层必须退回详情');
  assert.equal(r.chapterIdx, -1, '章节下标清掉（防跨书串位）');
  assert.equal(r.lastReadIdx, 1, '★ 详情层要能算出「继续阅读」并高亮第二章');
});

test('不在书架 / 没有目录时，reset 不会凭空造出进度', () => {
  const { r } = setup();
  r.shelf = [] as never;
  r.detail = { title: '测试书', kind: 'book', chapters: [] } as never;
  r.lastReadIdx = -1;
  r.reset();
  assert.equal(r.lastReadIdx, -1);
});
