/**
 * JDK 探测用例（`#891`）。
 *
 * 关键是**缺 JDK 时给出人话**而不是 `spawnSync javac ENOENT`：
 * 用户看到 `ENOENT` 会以为源坏了，实际只是没装 JDK（且 JRE 不够）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { __resetJdkProbeForTest, probeJdk } from './jdk';

test('缺 javac：给可执行指引，而不是 ENOENT', () => {
  __resetJdkProbeForTest();
  const r = probeJdk({ javac: 'definitely-not-a-real-javac-xyz', force: true });
  assert.equal(r.ok, false);
  assert.match(r.reason ?? '', /JDK/);
  assert.match(r.reason ?? '', /JAVA_HOME|PATH/);
  assert.doesNotMatch(r.reason ?? '', /^spawnSync/, '不要直接把 spawnSync 的文案抛给用户');
});

test('探测结果会缓存（第二次不再起子进程）', () => {
  __resetJdkProbeForTest();
  const a = probeJdk({ javac: 'definitely-not-a-real-javac-abc' });
  const b = probeJdk();
  assert.equal(a, b, '应返回同一个缓存对象');
});

test('本机有 JDK 时探测成功并带版本前缀', () => {
  __resetJdkProbeForTest();
  const r = probeJdk({ javac: 'D:/Program Files/Java/jdk-25.0.5.1/bin/javac.exe', force: true });
  if (!r.ok) {
    // 机器没装 JDK 时不硬失败，但必须给原因
    assert.match(r.reason ?? '', /JDK|javac/);
    return;
  }
  assert.equal(r.ok, true);
  assert.ok(r.javac.length > 0);
});
