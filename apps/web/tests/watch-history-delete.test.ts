/**
 * 观影历史删除语义回归（数据 bug：删除后刷新/重开详情会复活）。
 *
 * 两条不变量：
 *  1. `clearHistory` / `removeWatch` 必须**同删 shelf 里的 notShelf 行**（那是历史在服务端的副本），
 *     且**不动收藏行**（收藏行的 notShelf 为 false）；
 *  2. 设置页「清空观影历史」必须走 `reader.clearHistory()` ——
 *     只清本地 `yuedu-watch-history` 的话，下次启动 `hydrateShelf` 会从 shelf 回填 ⇒ 复活。
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import { useReaderStore, type ShelfBook } from '../src/stores/reader';

/** Node 测试环境没有 localStorage；reader store 初始化会读它 */
const memory = new Map<string, string>();
(globalThis as { localStorage?: Storage }).localStorage = {
  get length() { return memory.size; },
  clear: () => memory.clear(),
  getItem: (k: string) => memory.get(k) ?? null,
  key: (i: number) => [...memory.keys()][i] ?? null,
  removeItem: (k: string) => { memory.delete(k); },
  setItem: (k: string, v: string) => { memory.set(k, String(v)); },
};

beforeEach(() => {
  memory.clear();
  setActivePinia(createPinia());
});

function videoRow(key: string, notShelf: boolean): ShelfBook {
  return {
    key,
    sourceId: 'testsrc',
    payload: { id: key },
    title: key,
    kind: 'video',
    notShelf,
    updatedAt: 1,
  } as unknown as ShelfBook;
}

test('clearHistory：删除 shelf 里的 notShelf 历史行，保留收藏行', () => {
  const r = useReaderStore();
  r.shelf.push(videoRow('hist', true));
  r.shelf.push(videoRow('fav', false));
  r.watchHistory.push({ key: 'hist', sourceId: 'testsrc', payload: { id: 'hist' }, title: 'hist', updatedAt: 1 } as never);

  r.clearHistory();

  assert.equal(r.watchHistory.length, 0, '本地观看历史必须清空');
  assert.deepEqual(r.shelf.map((b) => b.key), ['fav'], 'notShelf 行（服务端副本）必须同删，收藏行必须保留');
});

test('removeWatch：只删该条历史行，不动收藏行', () => {
  const r = useReaderStore();
  r.shelf.push(videoRow('hist', true));
  r.shelf.push(videoRow('fav', false));
  r.watchHistory.push({ key: 'hist', sourceId: 'testsrc', payload: { id: 'hist' }, title: 'hist', updatedAt: 1 } as never);
  // 真实调用方传的是列表里的引用（reactive 代理），这里保持一致
  const e = r.watchHistory[0]!;

  r.removeWatch(e);

  assert.equal(r.watchHistory.length, 0);
  assert.deepEqual(r.shelf.map((b) => b.key), ['fav']);
});

test('设置页「清空观影历史」必须走 store.clearHistory（不能只清本地缓存）', () => {
  const src = fs.readFileSync(fileURLToPath(new URL('../src/views/SettingsView.vue', import.meta.url)), 'utf8');
  const start = src.indexOf('function clearWatch()');
  const end = src.indexOf('function clearShelf()');
  assert.ok(start > 0 && end > start, 'SettingsView 里应能找到 clearWatch / clearShelf');
  const fn = src.slice(start, end);
  assert.match(fn, /reader\.clearHistory\(\)/, '清空观影历史必须删服务端副本（走 store）');
  assert.doesNotMatch(fn, /localStorage\.removeItem\(/, '只清 localStorage 会在下次 hydrate 时被回填');
});
