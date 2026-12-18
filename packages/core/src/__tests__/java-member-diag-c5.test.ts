/**
 * `C-5` 未实现 `java.*` 成员的运行期诊断（只观测，零行为变化）。
 *
 * 锁四条：
 *  ① 调用未实现成员 ⇒ **返回值与 base 一致（空串）**，同时回传 1 条诊断；
 *  ② 连续调 5 次 ⇒ 诊断仍只有 1 条（「源 + 成员名」去重）；
 *  ③ 已实现成员（`java.base64Encode` / `java.ajax` 的属性读取）⇒ 不产生诊断；
 *  ④ 每源滑动窗口限流（仿 `apps/server/src/proxy-failure-log.ts`）：超出的丢弃。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createJsEvaluator } from '../selector/js';
import { createVariableStore } from '../store';
import { createJavaMemberDiagLog, javaMemberDiagLog } from '../selector/java-member-diag';

function captureWarn<T>(fn: () => T): { out: T; warns: string[] } {
  const warns: string[] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]) => {
    warns.push(a.map((x) => String(x)).join(' '));
  };
  try {
    return { out: fn(), warns };
  } finally {
    console.warn = orig;
  }
}

const memberWarns = (warns: string[]): string[] => warns.filter((w) => w.includes('[java-member]'));

test('C-5 ① 未实现成员：返回值仍空串，且诊断出现 1 次', () => {
  javaMemberDiagLog.reset();
  const ev = createJsEvaluator({ variables: createVariableStore(), sourceLabel: '测试源(https___t.com)' });
  const { out, warns } = captureWarn(() => ev(`java.utf8ToGbk('中文')`, {}));
  // 返回值与 base 逐字一致：Proxy 兜底 `() => ''`
  assert.equal(out, '', '未实现成员的返回值不得改变（仍空串）');
  const hits = memberWarns(warns);
  assert.equal(hits.length, 1, `诊断应恰好 1 条，实得：${JSON.stringify(warns)}`);
  assert.match(hits[0]!, /member=java\.utf8ToGbk/);
  assert.match(hits[0]!, /source=测试源\(https___t\.com\)/, '诊断必须带源身份（按源去重的前提）');
});

test('C-5 ② 连续调 5 次：诊断仍 1 条（源 + 成员名去重）', () => {
  javaMemberDiagLog.reset();
  const ev = createJsEvaluator({ variables: createVariableStore(), sourceLabel: '源A(https___a.com)' });
  const { out, warns } = captureWarn(() => {
    const got: unknown[] = [];
    for (let i = 0; i < 5; i += 1) got.push(ev(`java.createSign('x')`, {}));
    return got;
  });
  assert.deepEqual(out, ['', '', '', '', ''], '5 次调用的返回值都必须仍是空串');
  assert.equal(memberWarns(warns).length, 1, `5 次调用只报 1 条，实得：${JSON.stringify(memberWarns(warns))}`);
});

test('C-5 ③ 已实现成员不产生诊断（java.base64Encode 调用 / java.ajax 属性读取）', () => {
  javaMemberDiagLog.reset();
  const ev = createJsEvaluator({ variables: createVariableStore(), sourceLabel: '源B(https___b.com)' });
  const { out, warns } = captureWarn(() =>
    // 只**读取** java.ajax（不调用，避免真发请求）；读取已实现的键走 `prop in target` 分支
    ev(`[java.base64Encode('a'), typeof java.ajax]`, {}),
  );
  assert.deepEqual(out, ['YQ==', 'function']);
  assert.equal(memberWarns(warns).length, 0, `已实现成员不得报诊断：${JSON.stringify(warns)}`);
});

test('C-5 ④ 每源窗口内最多 5 条（超出丢弃；不同源各算各的）', () => {
  const sink: string[] = [];
  let t = 1_000;
  const log = createJavaMemberDiagLog({ windowMs: 60_000, maxPerSource: 5, now: () => t, sink: (l) => sink.push(l) });
  for (let i = 0; i < 8; i += 1) log.note('源X(id1)', `m${i}`);
  assert.equal(sink.length, 5, '窗口内每源最多 5 条');
  assert.equal(log.note('源Y(id2)', 'm0') !== null, true, '另一个源不受影响');
  // 窗口滑过 60s ⇒ 配额恢复
  t += 61_000;
  assert.notEqual(log.note('源X(id1)', 'm9'), null);
});
