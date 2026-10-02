/**
 * #82 回归护栏：482 源批量基线 + 「由通过变失败」差异检测。
 *
 * 为什么需要它：用户反复反馈「修复是修复问题，不是把好的修成坏的」。
 * 靠人工实测发现回归不可持续 → 把「四段链路」变成可 diff 的**结构化快照**：
 * 每源每段只记「判定 + 数量 + 错误类别」，不记原文（体积可控、可长期留存）。
 *
 * 用法：
 *   node scripts/baseline.mjs                     跑全量 → data/baseline/YYYY-MM-DD.json
 *   node scripts/baseline.mjs --limit 30          只跑前 30 个（冒烟）
 *   node scripts/baseline.mjs --offset 210 --limit 210   只跑第 211~420 个（分段跑全量用）
 *   node scripts/baseline.mjs --only 腾讯漫画      只跑名称匹配的源
 *   node scripts/baseline.mjs --only-file ids.txt  只跑 ids.txt 里列的源 id（每行一个；复跑故障清单用）
 *   node scripts/baseline.mjs --chain both            跑双链：搜索→正文 **且** 发现→正文
 *   node scripts/baseline.mjs --heartbeat-sec 30      心跳间隔（默认 30s，日志永不静默）
 *   node scripts/baseline.mjs --stall-abort-sec 300   停滞多久就抓现场并退出（退出码 3，交外层换新实例）
 *   node scripts/baseline.mjs --tag mytag          给输出文件加标签（data/baseline/<tag>.json）
 *   node scripts/baseline.mjs --concurrency 3     并发（默认 3；站点抖动大时降到 2）
 *   node scripts/baseline.mjs --diff <旧.json> [新.json]   只列「由通过变失败」的源
 *   node scripts/baseline.mjs --quiet              静默模式：每 25 个源才打一行（后台跑用）
 *
 * ⚠️ **带宽/并发护栏**（2026-09-21 新增，缺陷类T）：真正的网络请求发生在**服务端进程**里，
 *    所以护栏环境变量要设在**启动服务的那条命令**上（不是这个脚本）：
 *      YUEDU_NET_MAX_CONCURRENT=6     全局并发上限（默认 6）
 *      YUEDU_NET_MAX_PER_HOST=2       单主机并发上限（默认 2）
 *      YUEDU_NET_LINK_MBPS=100        线路带宽；护栏取 30%（默认 100 → 3.75MB/s）
 *      YUEDU_NET_MAX_BPS=<字节/秒>     直接指定上限（覆盖上一条）
 *      YUEDU_NET_MAX_BODY_MB=8        单响应体上限（超过截断 + 留痕）
 *
 * 判定口径（与 tmp/diag-sources.mjs 一致，避免两套标准）：
 *   搜索 ok = items > 0；详情 ok = 拿到 title；目录 ok = chapters > 0；正文 ok = paragraphs > 0 或 media
 * 关键词优先用源自己的 `checkKeyWord`（否则会把「站点确无此书」误判成失败）。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const has = (name) => args.includes(`--${name}`);

/* ── diff 模式：只报「由通过变失败」 ─────────────────────────────────── */
if (has('diff')) {
  const [oldFile, newFile] = args.filter((a) => a.endsWith('.json'));
  const oldB = JSON.parse(readFileSync(oldFile, 'utf8'));
  const newB = JSON.parse(readFileSync(newFile ?? newestBaseline(), 'utf8'));
  const stages = ['search', 'detail', 'toc', 'content'];
  const key = (b) => new Map(b.sources.map((s) => [s.id, s]));
  const o = key(oldB);
  const n = key(newB);
  let regress = 0;
  let fixed = 0;
  for (const [id, ns] of n) {
    const os = o.get(id);
    if (!os) continue;
    for (const st of stages) {
      if (!ns[st]) continue; // 前一段失败 → 该段没跑（不是回归）
      if (os[st]?.ok && !ns[st].ok) {
        regress++;
        console.log(`🔴 回归 ${ns.name} [${st}] ${os[st].n} → 失败(${ns[st].err ?? '?'})`);
      } else if (!os[st]?.ok && ns[st].ok) {
        fixed++;
      }
    }
  }
  console.log(`\n回归 ${regress} 处 / 转好 ${fixed} 处（对比 ${oldFile} ⇄ ${newFile ?? newestBaseline()}）`);
  console.log(regress === 0 ? '✅ 无「由通过变失败」——可以提交' : '❌ 存在回归，先解释再提交');
  process.exit(regress === 0 ? 0 : 1);
}

function newestBaseline() {
  const dir = 'data/baseline';
  if (!existsSync(dir)) throw new Error('还没有基线文件');
  const fs = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  if (!fs.length) throw new Error('还没有基线文件');
  return join(dir, fs[fs.length - 1]);
}

/* ── 取源清单 + 关键词 ─────────────────────────────────────────────── */
const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources;

/**
 * ★ 判定「checkKeyWord 能不能当搜索词用」——**逐字对齐上游**
 * `BookSource.getCheckKeyword(default)`（`BookSource.kt:216-224`）：
 *
 * ```kotlin
 * if (it.isNotBlank() && !it.contains("http") && !it.contains("::")
 *     && !it.contains("++") && !it.contains("--")) return it
 * return default
 * ```
 *
 * 为什么必须过滤：`++` / `--` / `::` / `http` 开头的 checkKeyWord 是**源作者给「校验」
 * 用的特殊写法**（比如 `++https://51acgs.com/comic/11778` = 校验时直接访问该 URL），
 * **不是搜索词**。旧版基线直接拿它去搜 ⇒ 必然 0 条 ⇒ 把好源判成故障源
 * （2026-10-02 用户点名「51漫画/飞卢/禁漫天堂都能访问却是故障」的根因之一）。
 */
function checkKeyWordUsable(kw) {
  return (
    typeof kw === 'string' &&
    kw.trim() !== '' &&
    !kw.includes('http') &&
    !kw.includes('::') &&
    !kw.includes('++') &&
    !kw.includes('--')
  );
}

/**
 * 搜索回退词表（★ 用户 2026-10-02 拍板：**只用 `我的`**，不得再加 `剑`/`剑来` 之类）。
 * 依据：上游 `CheckSource.keyword = "我的"`（`CheckSource.kt:17`）—— 用同一个词才能横向比较。
 * 第一个元素仍是源自带的有效 checkKeyWord（按上游 getCheckKeyword 语义过滤后）。
 */
const DEFAULT_KEYWORDS = ['我的'];

/** 源 id → checkKeyWord（文件源从语料读；导入源从 overlay 读） */
function keywordMap() {
  const m = new Map();
  const dir = 'data/sources/book-482';
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        const kw = j?.ruleSearch?.checkKeyWord;
        if (checkKeyWordUsable(kw)) m.set(f.replace(/\.json$/, ''), kw);
      } catch {
        /* 跳过坏文件 */
      }
    }
  }
  try {
    const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
    for (const s of ov.sources ?? []) {
      const kw = s?.raw?.ruleSearch?.checkKeyWord;
      if (s?.id && checkKeyWordUsable(kw)) m.set(s.id, kw);
    }
  } catch {
    /* 无 overlay */
  }
  return m;
}
const KW = keywordMap();

let targets = all.filter((s) => s.engine === 'legado' || !s.engine);
const only = flag('only');
if (only) {
  // 支持逗号分隔的多片段（复跑一组回归候选时用；单个片段行为不变）
  const frags = only.split(',').map((x) => x.trim()).filter(Boolean);
  targets = targets.filter((s) => frags.some((f) => s.id === f || (s.name ?? '').includes(f)));
}
/**
 * `--only-file <路径>`：只跑文件里列出的源 **id**（每行一个，`#` 开头为注释）。
 * 为什么需要：复跑「故障源清单」时 id 有 200+ 个，塞进命令行太长且容易被 shell 截断。
 */
const onlyFile = flag('only-file');
if (onlyFile) {
  const ids = new Set(
    readFileSync(onlyFile, 'utf8')
      .split('\n')
      .map((x) => x.trim())
      .filter((x) => x && !x.startsWith('#')),
  );
  targets = targets.filter((s) => ids.has(s.id));
}
const limit = Number(flag('limit', 0));
/**
 * 区间切片（2026-09-23 加）：`--offset 210 --limit 210` = 第 211~420 个。
 *
 * 为什么需要：614 源一次跑完时**服务端堆会触顶**
 * （`FATAL ERROR: Reached heap limit ... 4050.8 (4130.6) MB`，堆上限 4144MB）。
 * 实测内存是**锯齿**不是泄漏（150 源跑完 heap 从峰值 1.1GB 回落到 97MB），
 * 所以拆段跑、段与段之间让进程自然释放，峰值就不累积。
 * 只给 `--limit` 时行为与以前完全一致（仍从第 0 个开始）。
 */
const offset = Number(flag('offset', 0));
if (offset > 0) targets = targets.slice(offset, limit > 0 ? offset + limit : undefined);
else if (limit > 0) targets = targets.slice(0, limit);
/**
 * ★ **跑哪条链**（2026-10-02 用户要求「跑双链：搜索→正文；发现→正文」）。
 *   `search`（默认，与历史基线可比）· `explore`（只跑发现链）· `both`（两条都跑）。
 *
 * 为什么必须两条都跑：`searchUrl` 为空的源只能走发现页，搜索链必然 0 条把它判成故障；
 * 而「发现页能列书、点进去正文却是空」也是独立失败面。两条链的 `ok` 判定口径完全相同。
 */
const CHAIN = (flag('chain', 'search') ?? 'search').toLowerCase();
if (!['search', 'explore', 'both'].includes(CHAIN)) throw new Error(`--chain 只支持 search|explore|both，实得 ${CHAIN}`);

/** 哪些源声明了 `exploreUrl`（只有它们才值得跑发现链） */
function exploreMap() {
  const m = new Set();
  const dir = 'data/sources/book-482';
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        if (String(j?.exploreUrl ?? '').trim()) m.add(f.replace(/\.json$/, ''));
      } catch {
        /* 跳过坏文件 */
      }
    }
  }
  try {
    const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
    for (const s of ov.sources ?? []) {
      if (s?.id && String(s?.raw?.exploreUrl ?? '').trim()) m.add(s.id);
    }
  } catch {
    /* 无 overlay */
  }
  return m;
}
const EXPLORE_IDS = exploreMap();

const CONC = Number(flag('concurrency', 3));
/** 静默模式：后台跑时每 25 个源才打一行，避免刷屏/抢 IO */
const QUIET = args.includes('--quiet');

/* ── 单源四段 ──────────────────────────────────────────────────────── */
const clip = (s, n = 120) => {
  const t = String(s ?? '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 错误 → 类别（把长尾错误归一，便于统计与 diff） */
function errClass(d) {
  if (!d) return 'NO_RESPONSE';
  if (d.error) {
    const det = d.detail ?? {};
    const input = String(det.input ?? '');
    if (/is not a function/.test(input)) return `RULE_PARSE:NOT_A_FUNCTION:${clip(input.match(/[\w.$]+ is not a function/)?.[0] ?? '', 40)}`;
    if (/Maximum call stack/.test(input)) return 'RULE_PARSE:STACK_OVERFLOW';
    if (/Unexpected token '<'/.test(input)) return 'RULE_PARSE:HTML_AS_JSON';
    if (/Unexpected end of JSON/.test(input)) return 'RULE_PARSE:EMPTY_BODY';
    if (/is not defined/.test(input)) return `RULE_PARSE:NOT_DEFINED:${clip(input.match(/[\w.]+ is not defined/)?.[0] ?? '', 40)}`;
    if (/Cannot read propert/.test(input)) return 'RULE_PARSE:NULL_DEREF';
    return `${d.error}:${clip(input, 60)}`;
  }
  return null;
}

async function api(body, ms = 70_000) {
  try {
    const r = await fetch(`${BASE}/api/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
    return await r.json();
  } catch (e) {
    const err = e;
    return { error: err.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', detail: { input: err.message } };
  }
}

async function probe(src) {
  const rec = { id: src.id, name: src.name, search: null, detail: null, toc: null, content: null };
  const t0 = Date.now();
  /**
   * ★ 关键词：**逐个回退**，任一命中即算通过。
   *
   * 为什么不是「一个词定生死」：搜索 0 条**不等于源坏了** —— 常见是「该站确实没有这本书」。
   * 旧版只用一个词，把这类全部记成故障（用户 2026-10-02 质疑「故障率怎么这么高」）。
   * 现在按顺序试：① 源自带的 checkKeyWord（已按上游语义过滤）② **`我的`**（上游默认词）。
   * ★ 用户 2026-10-02 拍板：**只用 `我的`**，不许再加 `剑`/`剑来` —— 统一关键词才能横向比较。
   * 遇到**真错误**（网络/规则类）就不再换词（换词也救不回来，白打请求）。
   */
  const kws = [];
  const own = KW.get(src.id);
  if (own) kws.push(own);
  for (const dk of DEFAULT_KEYWORDS) if (!kws.includes(dk)) kws.push(dk);
  let s = null;
  let usedKw = kws[0];
  for (const kw of kws) {
    s = await api({ sourceId: src.id, action: 'search', keyword: kw }, 75_000);
    usedKw = kw;
    if ((s?.items ?? []).length) break;
    if (errClass(s)) break; // 真错误 ⇒ 不换词重试
  }
  const items = s?.items ?? [];
  rec.search = { ok: items.length > 0, n: items.length, ms: Date.now() - t0, kw: usedKw };
  const ec = errClass(s);
  if (ec) rec.search.err = ec;
  if (s?.hint) rec.search.hint = clip(s.hint, 80);
  if (!items.length) {
    rec.totalMs = Date.now() - t0;
    return rec;
  }

  const t1 = Date.now();
  const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(items[0].payload ?? {}) }, 75_000);
  const chs = d?.chapters ?? [];
  rec.detail = { ok: !!d?.title, n: chs.length, ms: Date.now() - t1, title: clip(d?.title, 40) };
  const ec2 = errClass(d);
  if (ec2) rec.detail.err = ec2;
  if (!chs.length) {
    rec.totalMs = Date.now() - t0;
    return rec;
  }

  rec.toc = { ok: true, n: chs.length };
  if (!rec.detail.ok) rec.toc.partial = true;

  const t2 = Date.now();
  const c = await api({ sourceId: src.id, action: 'content', id: JSON.stringify(chs[0].payload ?? {}) }, 75_000);
  const paras = c?.paragraphs ?? [];
  rec.content = { ok: paras.length > 0 || !!c?.media, n: paras.length, ms: Date.now() - t2, media: !!c?.media };
  const ec3 = errClass(c);
  if (ec3) rec.content.err = ec3;
  rec.totalMs = Date.now() - t0;
  return rec;
}

/**
 * ★ **发现链**：`发现(home) → 详情 → 目录 → 正文`（2026-10-02 用户要求「跑双链」）。
 *
 * 为什么必须单独跑：**不能假设搜索通过的源发现也通**（反之亦然）。语料里
 * `searchUrl` 为空的源只能走发现页；而「发现页能列出书、点进去正文却是空」是
 * 完全独立的失败面（`#150` 的正文空就有这类）。旧基线只跑搜索链 ⇒ 这类源**测不到**。
 *
 * 与搜索链共用同一套判定口径（items>0 / title / chapters>0 / paragraphs>0）。
 * 只有声明了 `exploreUrl` 的源才跑（没声明的跑了也是 UNSUPPORTED，白打请求）。
 */
async function probeExplore(src, rec, hasExplore) {
  if (!hasExplore) return;
  const t0 = Date.now();
  const e = { home: null, detail: null, toc: null, content: null };
  rec.explore = e;

  /**
   * ★ **必须两步**（对齐前端 `stores/discover.ts` 的真实流程）：
   *   ① `home` —— 多数源的发现页先返回的是**分类清单**（`filters[].options[]`），`items` 为空；
   *   ② `category`（`filters: { explore: <选中分类的 value> }`）—— 才是真正的第一页列表。
   * ⚠️ 只打 `home` 就断言 `items>0` 会把「发现页其实好用的源」判成失败
   * （`packages/facade/src/hub.ts` 的 `verifySource` 目前就是这么判的 ⇒ 已登记缺陷，见 backlog）。
   */
  const h = await api({ sourceId: src.id, action: 'home' }, 75_000);
  let items = h?.items ?? [];
  let usedCat = '';
  let catResp = null;
  if (!items.length) {
    const opts = (h?.filters ?? []).flatMap((f) => (Array.isArray(f?.options) ? f.options : []));
    const pick = opts.find((o) => o && typeof o.value === 'string' && o.value.trim());
    if (pick) {
      usedCat = String(pick.name ?? '');
      catResp = await api(
        { sourceId: src.id, action: 'category', filters: { explore: String(pick.value) }, page: 1 },
        75_000,
      );
      items = catResp?.items ?? [];
    }
  }
  const resp = items.length ? (catResp ?? h) : h;
  e.home = { ok: items.length > 0, n: items.length, ms: Date.now() - t0 };
  if (usedCat) e.home.cat = clip(usedCat, 20);
  const ech = errClass(resp);
  if (ech) e.home.err = ech;
  const hint = resp?.hint ?? h?.hint;
  if (hint) e.home.hint = clip(hint, 80);
  if (!items.length) return;

  const t1 = Date.now();
  const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(items[0].payload ?? {}) }, 75_000);
  const chs = d?.chapters ?? [];
  e.detail = { ok: !!d?.title, n: chs.length, ms: Date.now() - t1, title: clip(d?.title, 40) };
  const ec2 = errClass(d);
  if (ec2) e.detail.err = ec2;
  if (!chs.length) return;

  e.toc = { ok: true, n: chs.length };
  if (!e.detail.ok) e.toc.partial = true;

  const t2 = Date.now();
  const c = await api({ sourceId: src.id, action: 'content', id: JSON.stringify(chs[0].payload ?? {}) }, 75_000);
  const paras = c?.paragraphs ?? [];
  e.content = { ok: paras.length > 0 || !!c?.media, n: paras.length, ms: Date.now() - t2, media: !!c?.media };
  const ec3 = errClass(c);
  if (ec3) e.content.err = ec3;
}

/* ── 并发执行（低并发 + 进度输出 + **停滞看门狗**） ─────────────────── */
const results = [];
let done = 0;
const queue = [...targets];
const T0 = Date.now();
let lastProgressAt = Date.now();
const HB_SEC = Number(flag('heartbeat-sec', 30));
const STALL_SEC = Number(flag('stall-abort-sec', 300));

function markOf(rec) {
  if (CHAIN === 'explore') return ['home', 'detail', 'toc', 'content'].map((k) => (rec.explore?.[k]?.ok ? '●' : '○')).join('');
  if (CHAIN === 'both') {
    const s1 = ['search', 'detail', 'toc', 'content'].map((k) => (rec[k]?.ok ? '●' : '○')).join('');
    const s2 = rec.explore ? ['home', 'detail', 'toc', 'content'].map((k) => (rec.explore?.[k]?.ok ? '●' : '○')).join('') : '····';
    return `S:${s1} E:${s2}`;
  }
  return ['search', 'detail', 'toc', 'content'].map((k) => (rec[k]?.ok ? '●' : '○')).join('');
}
function progressLine(rec) {
  const err = rec.search?.err ?? rec.explore?.home?.err ?? '';
  return `[${String(done).padStart(3)}/${targets.length}] ${markOf(rec)} ${clip(rec.name, 24)} ${rec.totalMs ?? ''}ms${err ? ` ${String(err).slice(0, 50)}` : ''}`;
}

async function worker() {
  while (queue.length) {
    const src = queue.shift();
    if (!src) break;
    let rec;
    try {
      rec = CHAIN === 'explore'
        ? { id: src.id, name: src.name }
        : await probe(src);
      if (CHAIN !== 'search') await probeExplore(src, rec, EXPLORE_IDS.has(src.id));
    } catch (e) {
      rec = { id: src.id, name: src.name, search: { ok: false, n: 0, err: `PROBE_THROW:${String(e).slice(0, 60)}` } };
    }
    results.push(rec);
    done++;
    lastProgressAt = Date.now();
    if (!QUIET || done % 25 === 0 || done === targets.length) console.log(progressLine(rec));
  }
}

/**
 * ★ **停滞看门狗**（2026-10-02 用户明确要求）：
 * 「长时间不响应…不要出现长时间无进展、无变化，也没有任何处理」。
 *
 * 两件事：
 * ① **心跳**：每 `--heartbeat-sec`（默认 30s）无条件打一行 —— 日志永远不会「静默」，
 *    哪怕一个源都没跑完，也能看出「还活着 / 卡了多久 / 卡在谁身上」。
 * ② **停滞升级**：空闲 ≥ `--stall-abort-sec`（默认 300s）时，
 *    **先抓现场**（`/api/diag` 的 `blocks` / `net` / `mem`，直接回答「是不是被同步阻塞卡住」），
 *    把已完成结果**落盘**（不丢），然后以退出码 3 结束 —— 外层分段脚本据此**换新实例续跑**，
 *    而不是无限等下去。（`#194` 实测单次同步阻塞最长 27s，正常不该出现 300s 无进展。）
 */
const hbTimer = setInterval(async () => {
  const idle = Math.round((Date.now() - lastProgressAt) / 1000);
  console.log(`[hb] ${done}/${targets.length} · 空闲 ${idle}s · 已用 ${Math.round((Date.now() - T0) / 1000)}s · 队列剩 ${queue.length}`);
  if (idle < HB_SEC * 2) return;
  let diag = null;
  try {
    const r = await fetch(`${BASE}/api/diag`, { signal: AbortSignal.timeout(6000) });
    diag = await r.json();
  } catch (e) {
    diag = { error: String(e) };
  }
  const line = `[STALL] 空闲 ${idle}s · diag=${JSON.stringify({
    mem: diag?.mem ? { heap: diag.mem.heapUsedMB, rss: diag.mem.rssMB, up: diag.mem.uptimeSec } : diag?.error,
    blocks: diag?.blocks,
    net: diag?.net,
  })}`;
  console.log(line);
  if (idle >= STALL_SEC) {
    console.log(`[STALL-ABORT] 空闲 ${idle}s ≥ ${STALL_SEC}s ⇒ 落盘已完成结果并退出（退出码 3，外层换新实例续跑）`);
    try {
      mkdirSync('data/baseline', { recursive: true });
      const tag = flag('tag') ?? `stall-${Date.now()}`;
      writeFileSync(
        `data/baseline/${tag}.partial.json`,
        JSON.stringify({ base: BASE, date: tag, total: results.length, partial: true, sources: results }, null, 1),
      );
    } catch {
      /* 落盘失败也不能卡死 */
    }
    console.log(`PARTIAL_DONE=${done}`);
    clearInterval(hbTimer);
    process.exit(3);
  }
}, Math.max(5, HB_SEC) * 1000);
if (typeof hbTimer.unref === 'function') hbTimer.unref();

await Promise.all(Array.from({ length: Math.max(1, CONC) }, () => worker()));
clearInterval(hbTimer);

/* ── 落盘 + 汇总 ──────────────────────────────────────────────────── */
mkdirSync('data/baseline', { recursive: true });
const stamp = flag('tag') ?? new Date().toISOString().slice(0, 10);
const out = {
  base: BASE,
  date: stamp,
  total: results.length,
  concurrency: CONC,
  elapsedMs: Date.now() - T0,
  sources: results.sort((a, b) => (a.id < b.id ? -1 : 1)),
};
const file = `data/baseline/${stamp}.json`;
writeFileSync(file, JSON.stringify(out, null, 1));

const stages = ['search', 'detail', 'toc', 'content'];
console.log(
  `\n护栏：并发 ${process.env.YUEDU_NET_MAX_CONCURRENT ?? 6} · 单主机 ${process.env.YUEDU_NET_MAX_PER_HOST ?? 2} · ` +
    `带宽 ${process.env.YUEDU_NET_MAX_BPS ?? `${Math.floor(((Number(process.env.YUEDU_NET_LINK_MBPS ?? 100) * 1e6) / 8) * 0.3)}B/s（线路×30%）`} · ` +
    `体积上限 ${process.env.YUEDU_NET_MAX_BODY_MB ?? 8}MB  ← 若与本行不符，说明**服务端**没按新代码重启`,
);
console.log('\n===== 分段通过率 =====');
for (const st of stages) {
  const pool = results.filter((r) => r[st]);
  const ok = pool.filter((r) => r[st].ok).length;
  console.log(`  ${st.padEnd(8)} ${String(ok).padStart(3)}/${String(pool.length).padEnd(3)} ${pool.length ? Math.round((ok / pool.length) * 100) : 0}%`);
}
if (CHAIN !== 'search') {
  console.log('\n===== 发现链通过率（home → detail → toc → content）=====');
  for (const st of ['home', 'detail', 'toc', 'content']) {
    const pool = results.filter((r) => r.explore?.[st]);
    const ok = pool.filter((r) => r.explore[st].ok).length;
    console.log(`  ${st.padEnd(8)} ${String(ok).padStart(3)}/${String(pool.length).padEnd(3)} ${pool.length ? Math.round((ok / pool.length) * 100) : 0}%`);
  }
  const noExplore = results.filter((r) => !r.explore).length;
  if (noExplore) console.log(`  （${noExplore} 个源未声明 exploreUrl ⇒ 不跑发现链）`);
}
const errs = new Map();
for (const r of results) {
  for (const st of stages) {
    const e = r[st]?.err;
    if (e) errs.set(e, (errs.get(e) ?? 0) + 1);
  }
  for (const st of ['home', 'detail', 'toc', 'content']) {
    const e = r.explore?.[st]?.err;
    if (e) errs.set(e, (errs.get(e) ?? 0) + 1);
  }
}
console.log('\n===== 错误类别 Top 20 =====');
[...errs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).forEach(([e, n]) => console.log(`  ${String(n).padStart(3)}  ${e}`));
console.log(`\n基线已写入 ${file}（${Math.round(out.elapsedMs / 1000)}s）`);

// ── 真实占用与错误分类（缺陷类T 的"事后可复核"）──────────────────────────────────
// 为什么必读：post8 曾出现「209 个主机同时报 10s 连接超时」而当时没有分类计数，
// 只能事后翻 JSON 统计。现在跑完自动拉 `/api/diag`，一眼看到「峰值在飞 / 累计字节 /
// 重试 / 连接超时数 / DNS 失败数 / 阻塞点」—— 判"本机侧还是站点侧"不需要再猜。
try {
  const diag = await (await fetch(`${BASE}/api/diag`)).json();
  const nt = diag.net ?? {};
  console.log('\n===== 服务端网络占用与错误分类（run 期间累计）=====');
  console.log(
    `  峰值在飞 ${nt.peakInFlight}（上限 ${diag.guard?.maxConcurrent}）· 尝试 ${nt.requests} 次 · ` +
      `重试 ${nt.retries}（恢复 ${nt.retryRecovered}）· 流量 ${((nt.bytes ?? 0) / 1048576).toFixed(1)}MB · ` +
      `截断 ${nt.truncated} · 限速等待 ${((nt.throttledMs ?? 0) / 1000).toFixed(1)}s`,
  );
  console.log(
    `  失败分类：连接超时 ${nt.errConnectTimeout ?? 0} · DNS ${nt.errDns ?? 0} · 连接重置 ${nt.errReset ?? 0} · ` +
      `整体超时 ${nt.errTimeout ?? 0} · 其它 ${nt.errOther ?? 0}`,
  );
  if (diag.env?.proxyMismatch) {
    console.log(
      '  ⚠️ 本机有代理环境变量但 Node 的 fetch 不走它（直连）——「curl 能通」不能证明「引擎能通」，' +
        '判可达性时务必对齐代理由：' + JSON.stringify(diag.env.proxyEnv),
    );
  }
} catch (e) {
  console.log(`（读 /api/diag 失败，跳过占用统计：${e instanceof Error ? e.message : e}）`);
}
console.log('对比回归：node scripts/baseline.mjs --diff data/baseline/<旧>.json');
