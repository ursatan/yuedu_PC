/**
 * R88 `P2-7` 启动期 env 校验的回归锁（`apps/server/src/env-check.ts`）。
 *
 * 四组断言：
 *  ① 合规值一个都不动（`delete` 只发生在非法值上）；
 *  ② 端口 / 布尔 / 整数非法 ⇒ 记 issue + **删除变量**（= 回落读取点默认值），不抛错；
 *  ③ `YUEDU_DATA_DIR` 相对路径 ⇒ 只 warn（**保留值**，兼容现状），其它 path 为空 ⇒ 删除；
 *  ④ `YUEDU_ENV_STRICT=1` ⇒ 第一条问题就抛错，消息里带变量名与原值。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkEnv, checkStartupEnv, ENV_SPECS, judgeEnv } from '../env-check';

test('#R88 ① 合规值一个都不动', () => {
  const env: Record<string, string | undefined> = {
    PORT: '3100',
    YUEDU_HOST_GUARD: '0',
    YUEDU_LOG_RETENTION_DAYS: '0',
    YUEDU_DATA_DIR: 'D:\\yuedu-data',
    YUEDU_WEB_DIST: '/opt/yuedu/dist',
    YUEDU_TOC_CONC: '6',
    YUEDU_NOT_IN_TABLE: 'whatever',
  };
  const r = checkEnv(env);
  assert.deepEqual(r.issues, []);
  assert.equal(env.PORT, '3100');
  assert.equal(env.YUEDU_HOST_GUARD, '0');
  assert.equal(env.YUEDU_LOG_RETENTION_DAYS, '0', '0 对保留期合法');
  assert.equal(env.YUEDU_NOT_IN_TABLE, 'whatever', '表外变量一律不动');
});

test('#R88 ② 端口 / 布尔 / 整数非法 ⇒ issue + 删除（回落默认）', () => {
  const env: Record<string, string | undefined> = {
    PORT: 'abc',
    YUEDU_RENDER_PORT: '70000',
    YUEDU_LOG_SINK: 'true',
    YUEDU_TOC_CONC: '0',
    YUEDU_JS_CONTENT_TIMEOUT_MS: '20s',
    YUEDU_CACHE_RETENTION_DAYS: '0',
  };
  const r = checkEnv(env);
  assert.equal(r.issues.length, 5, `应报 5 条，实际：${JSON.stringify(r.issues)}`);
  for (const name of ['PORT', 'YUEDU_RENDER_PORT', 'YUEDU_LOG_SINK', 'YUEDU_TOC_CONC', 'YUEDU_JS_CONTENT_TIMEOUT_MS']) {
    assert.equal(env[name], undefined, `${name} 必须被删掉（回落默认）`);
  }
  assert.equal(env.YUEDU_CACHE_RETENTION_DAYS, '0', '允许 0 的整数不许被删');
  assert.equal(r.issues.every((i) => i.action === 'reset'), true);
});

test('#R88 ③ 路径类：数据目录相对路径只 warn，空值删除', () => {
  const rel = checkEnv({ YUEDU_DATA_DIR: 'data' });
  assert.equal(rel.issues.length, 1);
  assert.equal(rel.issues[0]?.action, 'warn', '相对路径只提示，不改用户的值（兼容现状）');

  const abs = checkEnv({ YUEDU_DATA_DIR: 'F:\\yuedu\\data' });
  assert.deepEqual(abs.issues, [], 'Windows 盘符路径算绝对路径');

  const empty = checkEnv({ YUEDU_WEB_DIST: '   ' });
  assert.equal(empty.issues.length, 1);
  assert.equal(empty.issues[0]?.action, 'reset');
});

test('#R88 ④ YUEDU_ENV_STRICT=1 ⇒ 抛错（fail-fast），消息带变量名与原值', () => {
  const env: Record<string, string | undefined> = { YUEDU_ENV_STRICT: '1', PORT: 'abc' };
  assert.throws(
    () => checkStartupEnv(env),
    (e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      assert.match(msg, /YUEDU_ENV_STRICT=1/);
      assert.match(msg, /PORT="abc"/);
      return true;
    },
  );

  // 非严格模式：只 warn 不抛（同一个非法值）
  const loose: Record<string, string | undefined> = { PORT: 'abc' };
  const r = checkStartupEnv(loose);
  assert.equal(r.issues.length, 1);
  assert.equal(loose.PORT, undefined);
});

test('#R88 ⑤ 每一条 spec 的变量名都是真实 env 名（表不能写错字）', () => {
  for (const spec of ENV_SPECS) {
    assert.match(spec.name, /^[A-Z][A-Z0-9_]*$/, `非法变量名：${spec.name}`);
    assert.equal(judgeEnv(spec, spec.kind === 'bool' ? '0' : spec.kind === 'port' ? '3000' : spec.kind === 'int' ? '1' : 'F:\\x'), null, `${spec.name} 的合规样例必须通过`);
  }
});
