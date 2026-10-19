/**
 * `#526` P1-1b **指纹第二层**对照验证（不需要起服务，直连 CDP）。
 *
 * 用法：
 *   npx tsx scripts/probe-526-stealth.mts              # 关闭第二层（对照 A）
 *   YUEDU_STEALTH=1 npx tsx scripts/probe-526-stealth.mts   # 打开第二层（对照 B）
 *
 * ★ 判据（**只补缺失项，不篡改已有值** ⇒ 断言必须按「补齐」而不是「改写」来写）：
 *   · `webdriver` 恒 false（第一层启动参数已保证，第二层只做兜底）；
 *   · `plugins` / `mimeTypes` 长度 > 0、`chrome` 不再是 undefined；
 *   · `languages` ≥ 2 项。
 * 拿 ‑‑key 复用同 profile 时记得先 killSession，否则读到的是旧进程。
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquire, attachPageSession, release, setBrowserProfileRoot } from '../apps/server/src/browser-session.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DATA_URL =
  'data:text/html,' + encodeURIComponent('<!doctype html><title>p526</title><body>P526 stealth probe</body>');

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'yuedu-p526-'));
  setBrowserProfileRoot(root);
  const key = 'src:probe526';
  const { session } = await acquire(key, { headless: true });
  try {
    const { cdp, sessionId } = await attachPageSession(session);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: DATA_URL }, sessionId);
    await sleep(1500);
    const r = await cdp.send<{ result?: { value?: unknown } }>(
      'Runtime.evaluate',
      {
        expression:
          'JSON.stringify({ webdriver: navigator.webdriver, plugins: navigator.plugins.length, ' +
          'mime: navigator.mimeTypes.length, chrome: typeof window.chrome, languages: navigator.languages.length, ' +
          'stealth: String(window.__yueduStealth || "") })',
        returnByValue: true,
        awaitPromise: false,
      },
      sessionId,
    );
    cdp.close();
    const v = String(r.result?.value ?? '');
    console.log(`YUEDU_STEALTH=${process.env.YUEDU_STEALTH ?? '(default=on)'}`);
    console.log('  ', v);
    const j = JSON.parse(v) as Record<string, unknown>;
    const ok: string[] = [];
    const bad: string[] = [];
    (j.webdriver === false ? ok : bad).push(`webdriver=${String(j.webdriver)}`);
    (Number(j.plugins) > 0 ? ok : bad).push(`plugins=${String(j.plugins)}`);
    (Number(j.mime) > 0 ? ok : bad).push(`mimeTypes=${String(j.mime)}`);
    (j.chrome === 'object' ? ok : bad).push(`chrome=${String(j.chrome)}`);
    (Number(j.languages) >= 2 ? ok : bad).push(`languages=${String(j.languages)}`);
    console.log('  ✅ 达标:', ok.join(' · ') || '(无)');
    if (bad.length) console.log('  ❌ 未达标:', bad.join(' · '));
  } finally {
    await release(key, { keepProfile: true });
  }
}

void main().catch((e) => {
  console.error('probe failed:', e);
  process.exitCode = 1;
});
