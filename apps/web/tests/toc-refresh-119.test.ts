/**
 * R119 **目录重拉共享闸门**的回归锁（`utils/toc-refresh.ts`，纯逻辑不碰网络）。
 *
 * 缺陷形态（用户 2026-12-28《太荒吞天诀》10s+）：七猫章节地址是
 * `data:;base64,<bookId>/<content_md5>,{"type":"qm"}` —— 地址由目录派生，
 * 正文 `content not found` 时只能重拉目录；而旧实现**每章失败各拉一遍整本**（5,469 章 15~21s），
 * 且结果不回写 ⇒ 下次打开继续旧 hash。
 *
 * 本用例锁住治本的四件事：
 *  ① 同一本书**在途**多次调用只触达一次 `fetchFresh`（并发多章共享）；
 *  ② 成功后在**冷却期**内再调不重抓（返回上次那份）；
 *  ③ 冷却过后允许重抓（目录真变了不能被永久挡住）；
 *  ④ 失败 / 空目录**不写冷却**（否则一次网络抖动会 2 分钟内都不能自愈）；
 *  ⑤ 新旧目录的匹配（先 url 后标题）与「整体替换目录、保留头部」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createTocRefreshGate, findChapterByUrlOrTitle, replaceToc, TOC_REFRESH_COOLDOWN_MS,
} from '../src/utils/toc-refresh';

interface Ch { title: string; payload: { chapterUrl: string } }

const ch = (title: string, url: string): Ch => ({ title, payload: { chapterUrl: url } });

/** 可注入时钟：`tick()` 推进毫秒 */
function clock(start = 1_000_000): { now: () => number; tick: (ms: number) => void } {
  let t = start;
  return { now: () => t, tick: (ms) => { t += ms; } };
}

test('R119 ① 同一本书在途 ⇒ 只打一次源站', async () => {
  const gate = createTocRefreshGate<Ch>({ now: () => 0 });
  let calls = 0;
  const fresh = [ch('第1章', 'u1')];
  const fetchFresh = async (): Promise<Ch[]> => { calls += 1; return fresh; };
  const [a, b, c] = await Promise.all([
    gate.run('book-a', fetchFresh),
    gate.run('book-a', fetchFresh),
    gate.run('book-a', fetchFresh),
  ]);
  assert.equal(calls, 1, '并发三次必须共享同一个在途 Promise');
  assert.equal(a, fresh);
  assert.equal(b, fresh);
  assert.equal(c, fresh);
  assert.deepEqual(gate.stats(), { inFlight: 0, cooling: 1 });
});

test('R119 ② 冷却期内不再重抓，③ 冷却过后允许重抓', async () => {
  const ck = clock();
  const gate = createTocRefreshGate<Ch>({ now: ck.now });
  let calls = 0;
  const first = [ch('第1章', 'old')];
  const second = [ch('第1章', 'new')];
  const run = () => gate.run('book-a', async () => { calls += 1; return calls === 1 ? first : second; });

  assert.equal(await run(), first);
  assert.equal(calls, 1);
  ck.tick(TOC_REFRESH_COOLDOWN_MS - 1);
  assert.equal(await run(), first, '冷却内必须返回上次那份（不重抓）');
  assert.equal(calls, 1);
  ck.tick(2);
  assert.equal(await run(), second, '冷却过后必须能重抓到新目录');
  assert.equal(calls, 2);
});

test('R119 ④ 失败 / 空目录都不写冷却（下次仍可自愈）', async () => {
  const gate = createTocRefreshGate<Ch>({ now: () => 0 });
  let calls = 0;
  const boom = async (): Promise<Ch[]> => { calls += 1; throw new Error('boom'); };
  assert.equal(await gate.run('book-a', boom), null);
  assert.equal(await gate.run('book-a', boom), null);
  assert.equal(calls, 2, '失败不该进冷却');

  let emptyCalls = 0;
  const empty = async (): Promise<Ch[]> => { emptyCalls += 1; return []; };
  assert.equal(await gate.run('book-b', empty), null);
  assert.equal(await gate.run('book-b', empty), null);
  assert.equal(emptyCalls, 2, '空目录（源抽风）不该进冷却');
  assert.deepEqual(gate.stats(), { inFlight: 0, cooling: 0 });
});

test('R119 ④b forget 清掉冷却后立刻可重抓', async () => {
  const gate = createTocRefreshGate<Ch>({ now: () => 0 });
  let calls = 0;
  const run = () => gate.run('book-a', async () => { calls += 1; return [ch('第1章', `u${calls}`)]; });
  await run();
  await run();
  assert.equal(calls, 1);
  gate.forget('book-a');
  await run();
  assert.equal(calls, 2);
});

test('R119 ⑤ 章节匹配：先按旧地址，再按标题兜底', () => {
  const chapters = [ch('第1章', 'u1'), ch('第2章', 'u2-new')];
  assert.equal(findChapterByUrlOrTitle(chapters, 'u1', '第9章')?.title, '第1章', '地址命中优先');
  assert.equal(findChapterByUrlOrTitle(chapters, 'u2-old', '第2章')?.payload.chapterUrl, 'u2-new', 'hash 变了要按标题兜底');
  assert.equal(findChapterByUrlOrTitle(chapters, '', '第2章')?.title, '第2章');
  assert.equal(findChapterByUrlOrTitle(chapters, 'nope', '不存在'), null);
});

test('R119 ⑤b 替换目录：保留头部、整体换章节表', () => {
  const detail = { title: '太荒吞天诀', author: '作者', chapters: [ch('第1章', 'old')], kind: 'book' };
  const chapters = [ch('第1章', 'new'), ch('第2章', 'new2')];
  const next = replaceToc(detail, chapters);
  assert.equal(next.title, '太荒吞天诀');
  assert.equal(next.author, '作者');
  assert.equal(next.kind, 'book');
  assert.deepEqual(next.chapters, chapters);
  assert.deepEqual(detail.chapters, [ch('第1章', 'old')], '不得原地改旧对象');
});
