/**
 * JVM 侧车 S1 端到端用例（`#891` D 阶段）。
 *
 * 真的调 javac / jar / java：编一个 `com.github.catvod.spider.Demo`，
 * 起常驻 SpiderRunner，通过行协议拿 `homeContent` / `categoryContent` 的结果。
 * 没装 JDK 的环境自动跳过（不把 CI 绑死在本机路径上）。
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { createJvmSidecar, findJavaBin } from './index';

function detectJdk(): { java: string; javac: string; jar: string; home: string } | undefined {
  const candidates = [
    process.env['JAVA_HOME'] ?? '',
    'C:/Program Files/Java/latest',
    'D:/Program Files/Java/jdk-25.0.5.1',
  ].filter(Boolean);
  const platform = process.platform === 'win32';
  for (const home of candidates) {
    const bin = (n: string): string => join(home, 'bin', platform ? `${n}.exe` : n);
    const java = bin('java');
    const javac = bin('javac');
    const jar = bin('jar');
    if ([java, javac, jar].every(existsSync)) return { java, javac, jar, home };
  }
  return undefined;
}

const JDK = detectJdk();

const DEMO_JAVA = `package com.github.catvod.spider;
public class Demo {
  public String homeContent(boolean filter) {
    return "{\\"class\\":[{\\"type_id\\":\\"1\\",\\"type_name\\":\\"电影\\"}],\\"list\\":[]}";
  }
  public String categoryContent(String tid, String pg, boolean filter) {
    StringBuilder b = new StringBuilder();
    b.append("{\\"list\\":[{\\"vod_id\\":\\"1\\",\\"vod_name\\":\\"item-");
    b.append(tid).append('-').append(pg);
    b.append("\\"}]}");
    return b.toString();
  }
  public String boom() { throw new IllegalStateException("故意失败"); }
  /** \`#1016\` 模拟真实 spider：登录态从 WebView 的 CookieManager 取 */
  public String cookie(String url) {
    return android.webkit.CookieManager.getInstance().getCookie(url);
  }
}
`;

/** `#1016` 用例要一起编的桩（Demo 直接引用 android.webkit.CookieManager） */
const STUB_SOURCES = ['CookieManager.java', 'ValueCallback.java'];

function buildDemoJar(jdk: NonNullable<typeof JDK>): { jar: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'jvm-sidecar-test-'));
  const src = join(dir, 'Demo.java');
  const classes = join(dir, 'classes');
  const out = join(dir, 'demo.jar');
  mkdirSync(classes, { recursive: true });
  writeFileSync(src, DEMO_JAVA, 'utf8');
  const here = dirname(fileURLToPath(import.meta.url));
  const stubSources = STUB_SOURCES.map((f) => join(here, '..', 'assets', 'stubs', 'android', 'webkit', f));
  execFileSync(jdk.javac, ['-encoding', 'UTF-8', '-d', classes, src, ...stubSources], { stdio: 'pipe' });
  execFileSync(jdk.jar, ['cf', out, '-C', classes, '.'], { stdio: 'pipe' });
  return { jar: out, dir };
}

test('findJavaBin：优先 JAVA_HOME，其次 PATH', () => {
  if (JDK) {
    process.env['JAVA_HOME'] = JDK.home;
    assert.equal(findJavaBin('java'), JDK.java);
  }
  assert.equal(typeof findJavaBin('java'), 'string');
});

test('S1 端到端：编译 Demo jar → 常驻 JVM → 行协议取 home/category', { skip: !JDK ? 'JDK 未安装' : false }, async () => {
  const jdk = JDK!;
  const built = buildDemoJar(jdk);
  const here = dirname(fileURLToPath(import.meta.url));
  const assetsDir = join(here, '..', 'assets');
  const sidecar = createJvmSidecar({
    java: jdk.java,
    javac: jdk.javac,
    assetsDir,
    cacheDir: join(built.dir, 'sidecar-cache'),
    callTimeoutMs: 10_000,
    startTimeoutMs: 20_000,
  });

  try {
    sidecar.addJars(built.jar);
    await sidecar.start();
    assert.equal(sidecar.running, true);

    const home = await sidecar.call({
      className: 'com.github.catvod.spider.Demo',
      method: 'homeContent',
      args: [true],
    });
    assert.equal(home.ok, true, home.data);
    assert.equal(home.id, '1');
    // data 是 JSON **字符串**（物理单行信封不被结果打穿）
    const parsed = JSON.parse(home.data) as { class: Array<{ type_name: string }> };
    assert.equal(parsed.class[0]?.type_name, '电影');

    const cat = await sidecar.call({
      className: 'com.github.catvod.spider.Demo',
      method: 'categoryContent',
      args: ['1', '2', false],
    });
    assert.equal(cat.ok, true, cat.data);
    assert.equal(JSON.parse(cat.data).list[0].vod_name, 'item-1-2');

    const bad = await sidecar.call({
      className: 'com.github.catvod.spider.Demo',
      method: 'boom',
      args: [],
    });
    assert.equal(bad.ok, false);
    assert.match(bad.data, /故意失败/);

    // `#1016` WebView Cookie 桥：下发的 cookie 由 CookieManager 桩按主机返回
    const withCookie = await sidecar.call({
      className: 'com.github.catvod.spider.Demo',
      method: 'cookie',
      args: ['https://www.bilibili.com/video/BV1'],
      webCookies: { 'bilibili.com': 'SESSDATA=abc; bili_jct=xyz' },
    });
    assert.equal(withCookie.ok, true, withCookie.data);
    assert.equal(withCookie.data, 'SESSDATA=abc; bili_jct=xyz');

    // 不匹配的主机拿不到（否则等于把 A 站登录态发给 B 站）
    const otherHost = await sidecar.call({
      className: 'com.github.catvod.spider.Demo',
      method: 'cookie',
      args: ['https://api.example.com/x'],
      webCookies: { 'bilibili.com': 'SESSDATA=abc' },
    });
    assert.equal(otherHost.data, '');

    // 下一请求不带 cookie ⇒ 必须清空（侧车是长生命周期进程）
    const cleared = await sidecar.call({
      className: 'com.github.catvod.spider.Demo',
      method: 'cookie',
      args: ['https://www.bilibili.com/video/BV1'],
    });
    assert.equal(cleared.data, '');
  } finally {
    sidecar.dispose();
    // Windows：java 进程退出前仍可能持有 demo.jar 句柄 ⇒ EBUSY。给退出留时间并重试清理。
    for (let i = 0; ; i += 1) {
      try {
        rmSync(built.dir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (i >= 20) throw e;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }
});

test('addJars：不存在的 jar 直接拒绝，不会等到 java 启动才炸', () => {
  const sidecar = createJvmSidecar({ cacheDir: join(tmpdir(), 'jvm-sidecar-never') });
  assert.throws(() => sidecar.addJars(join(tmpdir(), 'no-such-spider.jar')), /jar 不存在/);
});
