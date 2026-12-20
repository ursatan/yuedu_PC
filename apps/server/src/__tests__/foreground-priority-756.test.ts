/**
 * `#756` C **交互优先级兜底**回归锁。
 *
 * 用户观感「detail(stream) 8~9s」的根因：`#747` 的图片解密让路只认 `/api/run` 的前台计数，
 * 而前端点详情走 `/api/run/stream` ⇒ 没登记 ⇒ 主线程被 300ms 同步解密块持续挤占。
 * 受控实验（1612 章本地目录 + 40 张 300ms 解密图）：`/api/run` 1.1~2.4s，
 * `/api/run/stream` 6.8~8.4s（基线 0.8~1.0s）。
 *
 * 这里锁两层：
 *   · 闸本身的行为（忙碌等待/封顶/计数）；
 *   · 路由接线（三条交互路径都必须成对 enter/leave，`/api/diag` 必须暴露 priority）。
 *
 * R40：`/api/diag` 那部分已换成**行为断言**（起 app → 打 `/api/diag` → 看 `priority` 字段）；
 * 剩下的 `/api/run`、`/api/run/stream`、`/api/aggregate/search` 仍是**源码层锁** ——
 * 要行为断言得先有能跑起来的真源（本仓不带源，测试里只能造假引擎），而假引擎跑不出
 * 「8~9s 的图片解密挤占」这个现场；换成空转断言反而会丢掉这条锁的意图，故保留并注明。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { startServerApp } from './helpers/ctx';
import { createForegroundGate } from '../foreground-gate';

// 批3：路由装配已搬到 app.ts（index.ts 只剩启动）—— 断言位置随之改，判据不变
const APP = readFileSync(join(process.cwd(), 'src/app.ts'), 'utf8');
// 批4 C4-11：/api/run、/api/run/stream、/api/aggregate/search 已原样搬到 routes/run.ts
// —— 只改断言位置，判据（正则）一字不动
const RUN = readFileSync(join(process.cwd(), 'src/routes/run.ts'), 'utf8');

function routeBlock(src: string, startMarker: string, endMarker: string): string {
  const a = src.indexOf(startMarker);
  assert.ok(a >= 0, `找不到路由 ${startMarker}`);
  const b = src.indexOf(endMarker, a);
  assert.ok(b > a, `找不到 ${startMarker} 的结束标记`);
  return src.slice(a, b);
}

test('#756 闸：enter/leave 与峰值；resetCounters 只清累计量', () => {
  const gate = createForegroundGate();
  assert.equal(gate.snapshot().busy, 0);
  gate.enter();
  gate.enter();
  assert.deepEqual({ busy: gate.snapshot().busy, peak: gate.snapshot().peak }, { busy: 2, peak: 2 });
  gate.leave();
  gate.leave();
  gate.leave(); // 多减一次不能变负数（路由 finally 与应用层重复调用要安全）
  assert.equal(gate.snapshot().busy, 0);
  assert.equal(gate.snapshot().peak, 2);
  gate.resetCounters();
  assert.equal(gate.snapshot().peak, 0);
});

test('#756 闸：空闲立即返回 0；忙碌时等到 leave；封顶后放行', async () => {
  const gate = createForegroundGate({ pollMs: 5, yieldMaxMs: 200 });
  assert.equal(await gate.waitIdle(), 0);
  gate.enter();
  setTimeout(() => gate.leave(), 20);
  const waited = await gate.waitIdle();
  assert.ok(waited >= 10, `应在前台忙时等待，实际 ${waited}ms`);
  // 一直忙：最多等 yieldMaxMs 就放行，不能无限挂起（避免图片永远解不出来）
  gate.enter();
  const capped = await gate.waitIdle(40);
  assert.ok(capped >= 30 && capped < 400, `封顶等待异常：${capped}ms`);
  gate.leave();
  gate.leave();
});

test('#756 闸：解密队列/执行/让路计数进 snapshot', () => {
  const gate = createForegroundGate();
  gate.noteDecodeQueued();
  gate.noteDecodeQueued();
  gate.noteDecodeRun();
  gate.noteDecodeDeferred(120);
  gate.noteDecodeDeferred(0); // 立即放行不算「被推迟」
  const s = gate.snapshot().decode;
  assert.deepEqual(s, { queue: 2, peakQueue: 2, runs: 1, deferred: 1, deferredMs: 120 });
  gate.noteDecodeDone();
  assert.equal(gate.snapshot().decode.queue, 1);
  gate.resetCounters();
  assert.deepEqual(gate.snapshot().decode, { queue: 1, peakQueue: 0, runs: 0, deferred: 0, deferredMs: 0 });
});

test('#756 接线：/api/run 与 /api/run/stream 都登记前台在飞', () => {
  const run = routeBlock(RUN, "'/api/run',", "'/api/source-ui/eval'");
  assert.match(run, /foregroundGate\.enter\(\)/, '/api/run 必须 enter');
  assert.match(run, /foregroundGate\.leave\(\)/, '/api/run 必须 finally leave');
  const stream = routeBlock(RUN, "'/api/run/stream'", '// 多源聚合搜索');
  assert.match(stream, /foregroundGate\.enter\(\)/, '/api/run/stream 漏登记会复现 8~9s');
  assert.match(stream, /foregroundGate\.leave\(\)/, '/api/run/stream 必须在 finally 释放');
});

test('#756 接线（行为）：/api/diag 暴露 priority 快照，?reset=1 清累计量但保留在飞计数', async () => {
  // R40：原来这两条是 `readFileSync('routes/system/diag.ts')` 的正则，改成真打接口看字段。
  const srv = await startServerApp();
  try {
    const plain = await srv.app.inject({ method: 'GET', url: '/api/diag' });
    assert.equal(plain.statusCode, 200, `diag 应可读：${plain.body.slice(0, 200)}`);
    const body = JSON.parse(plain.body) as {
      priority?: { busy?: number; peak?: number; decode?: Record<string, number> };
    };
    assert.equal(typeof body.priority, 'object', 'diag 必须暴露 priority（否则现场无法判「谁在挤前台」）');
    assert.equal(typeof body.priority?.busy, 'number');
    assert.equal(typeof body.priority?.peak, 'number');
    assert.equal(typeof body.priority?.decode?.runs, 'number');

    const reset = await srv.app.inject({ method: 'GET', url: '/api/diag?reset=1' });
    assert.equal(reset.statusCode, 200);
    const after = JSON.parse(reset.body) as { priority?: { busy?: number; peak?: number; decode?: Record<string, number> } };
    assert.equal(after.priority?.peak, 0, '?reset=1 必须清零峰值');
    assert.equal(after.priority?.decode?.runs, 0, '?reset=1 必须清零累计执行数');
  } finally {
    await srv.stop();
  }
});

test('#756 接线：聚合搜索登记前台；图片解密走 waitIdle（源码层锁，保留理由见文件头）', () => {
  const agg = routeBlock(RUN, "'/api/aggregate/search'", 'return { registerRun, registerRunStream, registerAggregate };');
  assert.match(agg, /foregroundGate\.enter\(\)/);
  assert.match(agg, /foregroundGate\.leave\(\)/);
  assert.match(APP, /foregroundGate\.waitIdle\(\)/, '图片解密必须先等前台空闲');
});
