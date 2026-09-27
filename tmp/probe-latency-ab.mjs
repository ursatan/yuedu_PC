/**
 * ① 受控 A/B：**封面代理请求在飞时，/api/run（详情/目录）要多等多久**。
 *
 * 为什么用它：浏览器端测出来的是「复合耗时」（源站本身就要 10s 抓 2170 章目录），
 * 分不清有多少是「排队」。这里只动一个变量 —— 有没有并发封面请求 —— 差值就是排队成本。
 *
 * 依据：`packages/core/src/net/index.ts` 的 `globalSem`(6) / `hostSem`(2) 是**模块级单例**，
 * 引擎的 `/api/run` 与图片代理 `/api/proxy` **共用同一组槽位**，且信号量是 **FIFO**
 * ⇒ 先到的封面请求会把后来的 detail 顶在队尾。
 *
 * 用法：APP=http://127.0.0.1:3401 node tmp/probe-latency-ab.mjs
 */
const BASE = (process.env.APP ?? 'http://127.0.0.1:3401') + '/api';

const run = async (b, ms = 120000) => {
  const r = await fetch(`${BASE}/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(b), signal: AbortSignal.timeout(ms),
  });
  return r.json();
};
const diag = async () => (await (await fetch(`${BASE}/diag`)).json());
const proxied = (u) => `${BASE.replace('/api', '')}/api/proxy?u=${encodeURIComponent(u)}&cover=1`;

/** 并发拉一批封面（不读 body 也算在飞 —— 但我们读掉，避免连接悬挂） */
async function burstCovers(urls) {
  const ac = new AbortController();
  const tasks = urls.map(async (u) => {
    try {
      const r = await fetch(proxied(u), { signal: ac.signal });
      await r.arrayBuffer();
    } catch { /* 忽略 */ }
  });
  return { done: Promise.all(tasks), abort: () => ac.abort() };
}

// ---- 找一个「发现页可用」的源，取第一页条目（含封面）----
const sources = (await (await fetch(`${BASE}/sources?kind=legado`)).json()).sources;
const pool = sources.filter((s) => s.state.enabled && s.state.exploreEnabled && s.hasExplore !== false);

let chosen = null;
for (const s of pool.slice(0, 12)) {
  try {
    let r = await run({ sourceId: s.id, action: 'home' });
    if (!r.items?.length) {
      const g = r.filters?.[0];
      const o = g?.options?.find((x) => x.value && !x.header && (!x.kind || x.kind === 'url'));
      if (!g || !o) continue;
      r = await run({ sourceId: s.id, action: 'category', filters: { [g.key]: o.value } });
    }
    const items = r.items ?? [];
    if (items.length >= 8 && items[0]?.payload?.bookUrl) {
      chosen = { sourceId: s.id, name: s.name, items };
      break;
    }
  } catch { /* 换下一个源 */ }
}
if (!chosen) throw new Error('找不到可用的发现页源');
const covers = chosen.items.map((i) => (i.cover ? String(i.cover) : '')).filter(Boolean).slice(0, 40);
const payload = chosen.items[0].payload;
console.log(`源: ${chosen.name}（${chosen.sourceId}）· 条目 ${chosen.items.length} · 有封面 ${covers.length}`);

const timeDetail = async (label) => {
  await diag().then((d) => void d).catch(() => {});
  const before = await (await fetch(`${BASE}/diag`)).json().catch(() => null);
  const t0 = Date.now();
  const r = await run({ sourceId: chosen.sourceId, action: 'detail', id: JSON.stringify(payload) });
  const ms = Date.now() - t0;
  const after = await (await fetch(`${BASE}/diag`)).json().catch(() => null);
  console.log(
    `  ${label}: ${ms}ms · 章节 ${r.chapters?.length ?? 0} · 本轮上游请求 ${(after?.net?.requests ?? 0) - (before?.net?.requests ?? 0)}`,
  );
  return ms;
};

console.log('\n--- A. 安静时（无并发封面）---');
const quiet = [];
for (let i = 0; i < 3; i++) quiet.push(await timeDetail(`第${i + 1}次`));

console.log('\n--- B. 封面洪峰中（并发 40 张封面 + 同时发 detail）---');
const busy = [];
for (let i = 0; i < 2; i++) {
  const { done } = await burstCovers(covers);
  await new Promise((r) => setTimeout(r, 120)); // 让封面先占住槽位（FIFO 下才会顶住后面的）
  busy.push(await timeDetail(`第${i + 1}次（封面在飞）`));
  await done;
}

const avg = (a) => Math.round(a.reduce((s, x) => s + x, 0) / a.length);
console.log('\n===== 结论 =====');
console.log(JSON.stringify({
  安静均值ms: avg(quiet),
  封面洪峰均值ms: avg(busy),
  排队成本ms: avg(busy) - avg(quiet),
  倍数: Number((avg(busy) / Math.max(1, avg(quiet))).toFixed(2)),
  covers: covers.length,
}, null, 1));
