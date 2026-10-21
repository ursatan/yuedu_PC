/**
 * `#560` 书源目录解析：**默认值不能悄悄指向测试夹具**。
 *
 * 事故：`BOOK_DIR` 默认曾是 `tests/fixtures/sources/book`（502 文件里 499 个数字文件名），
 * 而 .bat 里 `set YUEDU_BOOK_DIR=…\data\sources\book-482` 把它盖住了 ⇒
 * 「走 .bat 正常、手动 node 起就加载夹具」，表现为**源 id 全变数字、导入的源凭空消失**，且没有任何提示。
 *
 * 这里锁四件事：
 *  ① 显式 env 优先（哪怕内容为空也要如实计数并给出告警）；
 *  ② 否则挑 `data/sources/book-<N>` 里**批号最大**且有源的那批（不是硬编码 482）；
 *  ③ 再退 `data/sources/book`；
 *  ④ 都没有才用夹具，**必须带 warning**（这是用户唯一能看到的信号）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolveBookDir } from '../source-dirs';

/** 假文件系统：dir → 文件名列表 */
function fakeFs(tree: Record<string, string[]>) {
  return {
    listDir: (p: string) => tree[p] ?? [],
    existsDir: (p: string) => p in tree,
  };
}

// ⚠️ 用 path.join 造键：Windows 下 path.join 出反斜杠，手写 '/' 的假目录树永远查不到
const ROOT = path.resolve('F:/repo');
const SRC = path.join(ROOT, 'data', 'sources');
const FIX = path.join(ROOT, 'tests', 'fixtures', 'sources', 'book');
const B = (n: number) => path.join(SRC, `book-${n}`);

test('S-① 显式 YUEDU_BOOK_DIR 优先，来源标 env', () => {
  const info = resolveBookDir({
    repoRoot: ROOT,
    envBookDir: B(482),
    ...fakeFs({
      [B(482)]: ['a.json', 'b.json', '_index.json'],
      [FIX]: ['1751.json'],
    }),
  });
  assert.equal(info.dir, B(482));
  assert.equal(info.origin, 'env');
  assert.equal(info.count, 2, '_index.json 不算源');
  assert.equal(info.warning, undefined);
});

test('S-② 没有 env ⇒ 挑 data/sources/book-<最大批号>，不是硬编码', () => {
  const info = resolveBookDir({
    repoRoot: ROOT,
    ...fakeFs({
      // 假文件系统要把 data/sources 自己也列出来，否则扫不到批次目录
      [SRC]: ['book-483', 'book-482', 'book-100'],
      [B(482)]: ['a.json'],
      [B(483)]: ['b.json', 'c.json'],
      [B(100)]: ['d.json'],
      [FIX]: ['1751.json'],
    }),
  });
  assert.equal(info.dir, B(483), '482 有源也不该选 —— 483 更新');
  assert.equal(info.origin, 'data');
  assert.equal(info.count, 2);
  assert.deepEqual(info.batches, ['book-483', 'book-482', 'book-100']);
});

test('S-③ 最大批号目录是空的 ⇒ 顺延到下一个有源的批次（不选空目录）', () => {
  const info = resolveBookDir({
    repoRoot: ROOT,
    ...fakeFs({
      [SRC]: ['book-483', 'book-482'],
      [B(483)]: ['_index.json'],
      [B(482)]: ['a.json'],
      [FIX]: ['1751.json'],
    }),
  });
  assert.equal(info.dir, B(482));
  assert.equal(info.count, 1);
});

test('S-④ 落到夹具必须带 warning（数字 id 的唯一解释）', () => {
  const info = resolveBookDir({
    repoRoot: ROOT,
    ...fakeFs({ [FIX]: ['1751.json', '3331.json'] }),
  });
  assert.equal(info.origin, 'fixtures');
  assert.equal(info.count, 2);
  assert.match(String(info.warning), /测试夹具/);
  assert.match(String(info.warning), /数字编号/);
  assert.match(String(info.warning), /YUEDU_BOOK_DIR/, '要告诉人怎么修');
});

test('S-⑤ env 指向空目录也要告警（显式指错同样是「加载错了」）', () => {
  const info = resolveBookDir({
    repoRoot: ROOT,
    envBookDir: B(999),
    ...fakeFs({ [B(999)]: [] }),
  });
  assert.equal(info.count, 0);
  assert.match(String(info.warning), /没有 \.json 源/);
});
