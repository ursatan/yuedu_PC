/**
 * `#642`（`#11`）端到端取证：**真引擎 + 真门面 + 真挑战页判据**跑一遍「撞 CF 硬拦截页」。
 *
 *   npx tsx tmp/probe-challenge-642.mts            # 顶点小说（404 + Attention Required）
 *   npx tsx tmp/probe-challenge-642.mts --status=403
 *   npx tsx tmp/probe-challenge-642.mts --body=normal   # 对照档：正常页面（不该带 netChallenge）
 *
 * ## 为什么要本地 mock 而不是打真站
 * `m.terry-haass.com` 本机**连不上**（CF 后面 20s 超时，直连/代理都一样，`curl` status=000）
 * ⇒ 拿真站做对照只会得到「网络不通」，说不出任何关于判据的话。
 * 本地 mock 能把「站点回什么」变成自变量：同一份真源规则、同一个真引擎，只换响应体/状态码
 * ⇒ 结论才落在「判据与记账」上（MEMORY ④：先证明测的就是那条路）。
 *
 * `antibotReplay` 返回 `null` = 有头 Chrome 也没过盾（`antibotPassPage` 失败时正是这个返回值），
 * 此时 `#11` 的旧行为是**静默回退成拦截页** ⇒ 引擎解析出 0 条。
 */
import fs from 'node:fs';
import http from 'node:http';
import { EngineHub } from '../packages/facade/src/index';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { createWorkerSandboxPool } from '../packages/core/src/index';

const arg = (name: string, dflt: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const STATUS = Number(arg('status', '404'));
const KIND = arg('body', 'cf'); // cf | normal

const CF_BLOCK_BODY =
  '<!DOCTYPE html><html><head><title>Access denied | www.example.com used Cloudflare</title></head>' +
  '<body><h1>Attention Required! | Cloudflare</h1>' +
  '<div id="cf-error-details"><span>Error 1020</span> Ray ID: 8a1b2c3d4e5f</div></body></html>';
const NORMAL_BODY =
  '<!doctype html><html><head><title>玄幻小说_顶点小说网</title></head><body>' +
  '<div class="col-md-6"><dl><dt><a href="/b/1/"><img src="/c/1.jpg"></a></dt>' +
  '<dd><h3><a href="/b/1/">开局一座神秘岛</a></h3><dd>作者：某某</dd><dd>分类：玄幻</dd>' +
  '<dd>最新：<a href="/b/1/2.html">第2章</a></dd></dl></div>' +
  '<div class="col-md-6"><dl><dt><a href="/b/2/"><img src="/c/2.jpg"></a></dt>' +
  '<dd><h3><a href="/b/2/">万古神帝</a></h3><dd>作者：飞天鱼</dd><dd>分类：玄幻</dd>' +
  '<dd>最新：<a href="/b/2/2.html">第2章</a></dd></dl></div>' +
  '</body></html>';

const server = http.createServer((_req, res) => {
  res.writeHead(STATUS, { 'content-type': 'text/html; charset=utf-8' });
  res.end(KIND === 'normal' ? NORMAL_BODY : CF_BLOCK_BODY);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as { port: number }).port;
const base = `http://127.0.0.1:${port}`;

const raw = JSON.parse(fs.readFileSync('data/sources/book-482/https___m.terry-haass.com.json', 'utf8')) as Record<
  string,
  unknown
>;
raw['bookSourceUrl'] = base; // 只换域名，规则一个字不动
raw['bookSourceName'] = `${String(raw['bookSourceName'])}（mock:${STATUS}/${KIND}）`;

const hub = new EngineHub({
  sandbox: createWorkerSandboxPool({ size: 2, defaultTimeoutMs: 10_000 }),
  // 有头 Chrome 也没过盾 —— 与 server 侧 antibotPassPage 失败后的返回值一致
  antibotReplay: async () => null,
});
hub.registerEngine(new LegadoEngine());
const id = 'probe642';
hub.importSource(raw, { id, state: { enabled: true, searchEnabled: true, exploreEnabled: true } });

console.log(`mock: ${base} status=${STATUS} body=${KIND}`);
const home = (await hub.run('home', id, { action: 'home', page: 1 })) as Record<string, unknown>;
const cats = ((home['filters'] as { options?: unknown[] }[] | undefined)?.[0]?.options ?? []) as Record<string, unknown>[];
console.log(`\n[home] items=${(home['items'] as unknown[]).length} 分类=${cats.length} netChallenge=${JSON.stringify(home['netChallenge'])}`);

const first = cats.find((c) => typeof c['value'] === 'string' && String(c['value']).includes('dingdiansort_1'));
const cat = (await hub.run('category', id, {
  action: 'category',
  page: 1,
  filters: { explore: String(first?.['value'] ?? '/dingdiansort_1_1.html') },
})) as Record<string, unknown>;
const items = (cat['items'] as Record<string, unknown>[]) ?? [];
console.log(`\n[category] 分类=${String(first?.['name'] ?? '?')} items=${items.length}`);
console.log(`[category] netChallenge=${JSON.stringify(cat['netChallenge'])}`);
for (const it of items.slice(0, 3)) console.log(`  · ${String(it['title'])} / ${String(it['author'] ?? '')} / ${String(it['bookUrl'] ?? '')}`);

console.log(
  `\n判据：${KIND === 'normal' ? '正常页 ⇒ 期望 netChallenge=undefined' : '拦截页 ⇒ 期望 netChallenge 带 url+via'} ` +
    `⇒ ${KIND === 'normal' ? (cat['netChallenge'] === undefined ? 'PASS' : 'FAIL') : cat['netChallenge'] ? 'PASS' : 'FAIL'}`,
);
server.close();
process.exit(0);
