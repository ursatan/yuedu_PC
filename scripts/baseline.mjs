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
 *   node scripts/baseline.mjs --chain auto            按源能力选链（**默认**，见下）
 *   node scripts/baseline.mjs --chain both            跑双链：搜索→正文 **且** 发现→正文
 *   node scripts/baseline.mjs --max-cats 6            发现链最多试几个分类才放弃（默认 6）
 *   node scripts/baseline.mjs --heartbeat-sec 30      心跳间隔（默认 30s，日志永不静默）
 *   node scripts/baseline.mjs --stall-abort-sec 300   停滞多久就抓现场并退出（退出码 3，交外层换新实例）
 *   node scripts/baseline.mjs --tag mytag          给输出文件加标签（data/baseline/<tag>.json）
 *   node scripts/baseline.mjs --concurrency 3     并发（默认 3；站点抖动大时降到 2）
 *   node scripts/baseline.mjs --diff <旧.json> [新.json]   只列「由通过变失败」的源
 *   node scripts/baseline.mjs --quiet              静默模式：每 25 个源才打一行（后台跑用）
 *
 * ★ **`--chain auto`（默认，2026-10-24 用户拍板的跑法）**——按源自身的入口能力选链，
 *   不再「不管有没有入口都打一遍」：
 *   | 源有 searchUrl | 源有 exploreUrl | 实际跑 |
 *   |---|---|---|
 *   | ✅ | ✅ | **双链**（搜索→正文 **且** 发现→正文） |
 *   | ✅ | ❌ | 只搜索链 |
 *   | ❌ | ✅ | 只发现链 |
 *   | ❌ | ❌ | 不跑，记 `chain:'-'`（**非故障**，另行单列） |
 *
 * ★ **发现链要「取到有效卡片」才算过**：首分类下经常是空页/全是分类导航，
 *   所以会**依次尝试最多 `--max-cats` 个分类**，直到拿到 `items>0 且至少一张卡片带 payload`；
 *   真错误（网络/规则类）出现就停止换分类（换也救不回来，白打请求）。
 *
 * ⚠️ **带宽/并发护栏**（2026-09-21 新增，缺陷类T）：真正的网络请求发生在**服务端进程**里，
 *    所以护栏环境变量要设在**启动服务的那条命令**上（不是这个脚本）：
 *      YUEDU_NET_MAX_CONCURRENT=6     全局并发上限（默认 6）
 *      YUEDU_NET_MAX_PER_HOST=2       单主机并发上限（默认 2）
 *      YUEDU_NET_LINK_MBPS=100        线路带宽；护栏取 **45%**（默认 100 → 5.6MB/s）
 *      YUEDU_NET_MAX_BPS=<字节/秒>     直接指定上限（覆盖上一条；**分档靠它**，见 §档位）
 *      YUEDU_NET_MAX_BODY_MB=8        单响应体上限（超过截断 + 留痕）
 *
 * ★ **档位**（2026-10-24 用户定，写进 `scripts/baseline-segmented.sh` 的 `PROFILE`）：
 *     `day`  日常档 —— 带宽 40%（≈5.0MB/s）· 并发 4~8 · 目标 ~45 分钟
 *     `night` 闲时档 —— 带宽 60%（≈7.5MB/s）· 并发 8~12~16 · 目标 ~30 分钟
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
 * ★ **跑哪条链**（2026-10-02 用户要求「跑双链：搜索→正文；发现→正文」；
 *   2026-10-24 升级为 **`auto` 按源能力选链**并设为默认）。
 *   `auto`（默认）· `search` · `explore` · `both`（后三个=强制，供定向复核/历史可比用）。
 *
 * 为什么必须两条都跑：`searchUrl` 为空的源只能走发现页，搜索链必然 0 条把它判成故障；
 * 而「发现页能列书、点进去正文却是空」也是独立失败面。两条链的 `ok` 判定口径完全相同。
 */
const CHAIN = (flag('chain', 'auto') ?? 'auto').toLowerCase();
if (!['auto', 'search', 'explore', 'both'].includes(CHAIN)) throw new Error(`--chain 只支持 auto|search|explore|both，实得 ${CHAIN}`);

/**
 * ★ **源入口能力**（2026-10-24）——**优先直接用 `/api/sources` 下发的 `hasSearch` / `hasExplore`**。
 *
 * 为什么不在基线里自己再读一遍源文件判：那是服务端 `apps/server/src/source-caps.ts`
 * 的 `computeHasSearch` / `computeHasExplore` 的**唯一实现**，已经覆盖了
 * ① legado 的 `ruleSearch.searchUrl` **嵌套写法**；② `rss` 订阅源（**恒有发现能力**，
 * 靠 `sortUrl` 分类表驱动；搜索看 `searchUrl`）。基线再写一份必然漂移（`#310` 教训）。
 *
 * ⇒ 文件扫描（`fileCapMap`）只作**老服务端没有这两个字段时**的兜底。
 */
function fileCapMap() {
  const m = { search: new Set(), explore: new Set() };
  const dir = 'data/sources/book-482';
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        const id = f.replace(/\.json$/, '');
        if (String(j?.searchUrl ?? '').trim()) m.search.add(id);
        if (String(j?.exploreUrl ?? '').trim()) m.explore.add(id);
      } catch {
        /* 跳过坏文件 */
      }
    }
  }
  try {
    const ov = JSON.parse(readFileSync('data/imported-sources.json', 'utf8'));
    for (const s of ov.sources ?? []) {
      if (!s?.id) continue;
      if (String(s?.raw?.searchUrl ?? '').trim()) m.search.add(s.id);
      if (String(s?.raw?.exploreUrl ?? '').trim()) m.explore.add(s.id);
    }
  } catch {
    /* 无 overlay */
  }
  return m;
}
const FILE_CAP = fileCapMap();
const CAP = new Map(
  all.map((s) => [
    s.id,
    {
      s: typeof s.hasSearch === 'boolean' ? s.hasSearch : FILE_CAP.search.has(s.id),
      e: typeof s.hasExplore === 'boolean' ? s.hasExplore : FILE_CAP.explore.has(s.id),
    },
  ]),
);

/** 某个源本次要跑哪些链（`auto` 按能力；其余按强制值，但仍跳过该源根本没声明的入口） */
function chainsFor(id) {
  const cap = CAP.get(id) ?? { s: false, e: false };
  if (CHAIN === 'auto') return { s: cap.s, e: cap.e };
  if (CHAIN === 'search') return { s: cap.s, e: false };
  if (CHAIN === 'explore') return { s: false, e: cap.e };
  return { s: cap.s, e: cap.e }; // both
}

const CONC = Number(flag('concurrency', 3));
/** 发现链：最多试几个分类才放弃（首分类常是空页/纯导航，必须能往后翻） */
const MAX_CATS = Number(flag('max-cats', 6));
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

async function probe(src, rec) {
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
  const c = await contentStep(src, chs[0]);
  const paras = c.res?.paragraphs ?? [];
  rec.content = {
    action: c.action,
    ok: c.action === 'play' ? !!c.res?.url : paras.length > 0 || !!c.res?.media,
    n: c.action === 'play' ? (c.res?.url ? 1 : 0) : paras.length,
    ms: Date.now() - t2,
    media: !!c.res?.media,
  };
  const ec3 = errClass(c.res);
  if (ec3) rec.content.err = ec3;
  rec.totalMs = Date.now() - t0;
  return rec;
}

/**
 * ★ **正文这一步该发什么动作**（2026-10-24 全量基线 Top2，**33 个源**挂在
 *   `UNSUPPORTED_ACTION@validate: content`）。
 *
 * 真因不是引擎坏了：**影视/CMS 源（kind=`maccms`）根本没有 `content`** ——
 * `engine-maccms` 只实现 `play`（返回 `UnifiedPlay`：直链 + 头 + 格式），
 * 前端 `apps/web/src/stores/player.ts` 对这类源本来就走 `runAction(sid,'play',…)`。
 * 基线一刀切发 `content` ⇒ 把「能正常播放的源」判成引擎能力边界，白占一整类失败。
 *
 * ⇒ 按源的 **kind** 选动作（与前端同一条判据，不另立标准）：
 *    `maccms` → `play`（ok = 拿到直链）；其余 → `content`（ok = 有段落或有 media）。
 */
function contentStep(src, first) {
  const id = JSON.stringify(first?.payload ?? {});
  if (isPlayKind(src)) {
    /**
     * ⚠️ `play` 必须带 `extra.playRaw`（**与前端 `stores/player.ts:127` 逐字同源**）：
     * CMS 源的「集数 → 直链」是靠 `playRaw`（那集的地址串）解析的，不带 ⇒
     * `SOURCE_INVALID@request: extra.playRaw` —— 那是**基线漏传**，不是源坏了
     * （本轮先漏过一次，爱奇艺资源就是这么被误判的）。
     */
    const p = first?.payload ?? {};
    return api(
      { sourceId: src.id, action: 'play', id, extra: { playRaw: String(p.raw ?? ''), from: String(p.from ?? '') } },
      75_000,
    ).then((res) => ({ action: 'play', res }));
  }
  return api({ sourceId: src.id, action: 'content', id }, 75_000).then((res) => ({ action: 'content', res }));
}

/** 播放型源：正文=播放地址（扩这里就等于扩前端 player.ts 的 mode 判据，改前先看那边） */
function isPlayKind(src) {
  return src.kind === 'maccms';
}

/**
 * ★ **发现链**：`发现(home) → 详情 → 目录 → 正文`（2026-10-02 用户要求「跑双链」）。
 *
 * 为什么必须单独跑：**不能假设搜索通过的源发现也通**（反之亦然）。语料里
 * `searchUrl` 为空的源只能走发现页；而「发现页能列出书、点进去正文却是空」是
 * 完全独立的失败面（`#150` 的正文空就有这类）。旧基线只跑搜索链 ⇒ 这类源**测不到**。
 *
 * 与搜索链共用同一套判定口径（items>0 / title / chapters>0 / paragraphs>0）。
 * 只有声明了 `exploreUrl` 的源才跑（没声明的跑了也是 UNSUPPORTED，白打请求）；
 * `auto` 模式下由 `chainsFor()` 决定，这里不再重复判断。
 */
async function probeExplore(src, rec) {
  const t0 = Date.now();
  const e = { home: null, detail: null, toc: null, content: null };
  rec.explore = e;

  /**
   * ★ **必须两步**（对齐前端 `stores/discover.ts` 的真实流程）：
   *   ① `home` —— 多数源的发现页先返回的是**分类清单**（`filters[].options[]`），`items` 为空；
   *   ② `category`（`filters: { explore: <选中分类的 value> }`）—— 才是真正的第一页列表。
   * ⚠️ 只打 `home` 就断言 `items>0` 会把「发现页其实好用的源」判成失败
   * （`packages/facade/src/hub.ts` 的 `verifySource` 目前就是这么判的 ⇒ 已登记缺陷，见 backlog）。
   *
   * ★★ **2026-10-24 升级：首分类可能没有内容卡片**（用户实测点名）。
   *   所以不再「只取第一个分类就下结论」，而是**依次尝试最多 `--max-cats` 个分类**，
   *   直到拿到 **有效内容卡片**（`items>0 且至少一张带 payload` —— 没 payload 的卡片进不了 detail）：
   *   - 命中 ⇒ 记下命中的分类名与尝试次数，继续 detail → toc → content；
   *   - 出现**真错误**（网络/规则类）⇒ 立刻停止换分类（换也救不回来，白打请求）；
   *   - 全试完只有「有卡片但不带 payload」⇒ 仍算列表 OK，用第一张卡片往下走（不新增失败面）。
   */
  const h = await api({ sourceId: src.id, action: 'home' }, 75_000);
  /** 有效内容卡片 = 能喂给 detail 的（必须带 payload） */
  const usable = (arr) => (Array.isArray(arr) ? arr.filter((it) => it && it.payload) : []);
  let resp = h;
  let items = usable(h?.items);
  let cardN = (h?.items ?? []).length;
  let usedCat = '';
  let triedCats = 0;
  const opts = (h?.filters ?? []).flatMap((f) => (Array.isArray(f?.options) ? f.options : []));
  if (!items.length && opts.length) {
    let fallback = null; // 有卡片但都不带 payload ⇒ 先存着，全试完没更好的就用它
    for (const pick of opts.slice(0, MAX_CATS)) {
      if (!pick || typeof pick.value !== 'string' || !pick.value.trim()) continue;
      triedCats += 1;
      const c2 = await api(
        { sourceId: src.id, action: 'category', filters: { explore: String(pick.value) }, page: 1 },
        75_000,
      );
      const n2 = (c2?.items ?? []).length;
      if (n2 && !fallback) fallback = c2;
      const u2 = usable(c2?.items);
      if (u2.length) {
        items = u2;
        resp = c2;
        cardN = n2;
        usedCat = String(pick.name ?? pick.value ?? '');
        break;
      }
      if (errClass(c2)) {
        resp = c2; // 真错误 ⇒ 记它的错误原文，不再换分类
        break;
      }
    }
    if (!items.length && fallback) {
      resp = fallback;
      items = fallback.items ?? [];
      cardN = items.length;
    }
  }
  e.home = { ok: items.length > 0, n: cardN, ms: Date.now() - t0 };
  if (usedCat) e.home.cat = clip(usedCat, 20);
  if (triedCats) e.home.tried = triedCats;
  const ech = errClass(resp);
  if (ech) e.home.err = ech;
  const hint = resp?.hint ?? h?.hint;
  if (hint) e.home.hint = clip(hint, 80);
  const first = items[0] ?? (resp?.items ?? [])[0] ?? null;
  if (!first) return;

  const t1 = Date.now();
  const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(first.payload ?? {}) }, 75_000);
  const chs = d?.chapters ?? [];
  e.detail = { ok: !!d?.title, n: chs.length, ms: Date.now() - t1, title: clip(d?.title, 40) };
  const ec2 = errClass(d);
  if (ec2) e.detail.err = ec2;
  if (!chs.length) return;

  e.toc = { ok: true, n: chs.length };
  if (!e.detail.ok) e.toc.partial = true;

  // 与搜索链同一条：`maccms` 这类播放型源走 `play`（见 `contentStep` 头注）
  const t2 = Date.now();
  const c = await contentStep(src, chs[0]);
  const paras = c.res?.paragraphs ?? [];
  e.content = {
    action: c.action,
    ok: c.action === 'play' ? !!c.res?.url : paras.length > 0 || !!c.res?.media,
    n: c.action === 'play' ? (c.res?.url ? 1 : 0) : paras.length,
    ms: Date.now() - t2,
    media: !!c.res?.media,
  };
  const ec3 = errClass(c.res);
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
  /** 跑了哪条就显示哪条（`auto` 模式下每条源的链不同） */
  const seg = (o, keys) => keys.map((k) => (o[k]?.ok ? '●' : '○')).join('');
  const hasS = !!(rec.search ?? rec.detail ?? rec.toc ?? rec.content);
  const s1 = hasS ? `S:${seg(rec, ['search', 'detail', 'toc', 'content'])}` : '';
  const s2 = rec.explore ? `E:${seg(rec.explore, ['home', 'detail', 'toc', 'content'])}` : '';
  return [s1, s2].filter(Boolean).join(' ') || '—(无入口)';
}
function progressLine(rec) {
  const err = rec.search?.err ?? rec.explore?.home?.err ?? '';
  return `[${String(done).padStart(3)}/${targets.length}] ${markOf(rec)} ${clip(rec.name, 24)} ${rec.totalMs ?? ''}ms${err ? ` ${String(err).slice(0, 50)}` : ''}`;
}

async function worker() {
  while (queue.length) {
    const src = queue.shift();
    if (!src) break;
    const cs = chainsFor(src.id);
    let rec;
    try {
      rec = { id: src.id, name: src.name, search: null, detail: null, toc: null, content: null };
      /**
       * ★ `rec.chain`：本次**实际跑了哪条链**，供汇总复核（`S`/`E`/`SE`/`-`）。
       *   `-` = 既无 searchUrl 也无 exploreUrl ⇒ **无入口，不是故障**，汇总里单列。
       */
      rec.chain = `${cs.s ? 'S' : ''}${cs.e ? 'E' : ''}` || '-';
      if (cs.s) await probe(src, rec);
      if (cs.e) await probeExplore(src, rec);
    } catch (e) {
      rec = { id: src.id, name: src.name, chain: rec?.chain ?? '-', search: { ok: false, n: 0, err: `PROBE_THROW:${String(e).slice(0, 60)}` } };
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
/** 链覆盖（`auto` 模式下每条源的链不同，先算好再落盘） */
const covS = results.filter((r) => r.chain?.includes('S')).length;
const covE = results.filter((r) => r.chain?.includes('E')).length;
const covBoth = results.filter((r) => r.chain === 'SE').length;
const covNone = results.filter((r) => r.chain === '-').length;
/** 「跑到正文」= 该链四段全 ok（用户视角的「这个源能用」） */
const S_KEYS = ['search', 'detail', 'toc', 'content'];
const E_KEYS = ['home', 'detail', 'toc', 'content'];
const fullS = results.filter((r) => r.content && S_KEYS.every((k) => r[k]?.ok)).length;
const fullE = results.filter((r) => r.explore?.content && E_KEYS.every((k) => r.explore[k]?.ok)).length;
const okAny = results.filter(
  (r) => (r.content && S_KEYS.every((k) => r[k]?.ok)) || (r.explore?.content && E_KEYS.every((k) => r.explore[k]?.ok)),
).length;
const stamp = flag('tag') ?? new Date().toISOString().slice(0, 10);
const out = {
  base: BASE,
  date: stamp,
  total: results.length,
  chain: CHAIN,
  maxCats: MAX_CATS,
  concurrency: CONC,
  /** 护栏实际值（**服务端进程**里生效的那套，不是本脚本的 env）——与其不符说明服务端没按新代码重启 */
  guard: {
    maxConcurrent: process.env.YUEDU_NET_MAX_CONCURRENT ?? null,
    maxPerHost: process.env.YUEDU_NET_MAX_PER_HOST ?? null,
    maxBps: process.env.YUEDU_NET_MAX_BPS ?? null,
    linkMbps: process.env.YUEDU_NET_LINK_MBPS ?? null,
    maxBodyMB: process.env.YUEDU_NET_MAX_BODY_MB ?? null,
  },
  cover: { search: covS, explore: covE, both: covBoth, none: covNone },
  elapsedMs: Date.now() - T0,
  sources: results.sort((a, b) => (a.id < b.id ? -1 : 1)),
};
const file = `data/baseline/${stamp}.json`;
writeFileSync(file, JSON.stringify(out, null, 1));

const stages = ['search', 'detail', 'toc', 'content'];
/**
 * ★ 护栏**实际生效值**要从服务端 `/api/diag` 读（不是读本脚本的 env）。
 * 为什么：护栏在**服务端进程**里初始化，env 挂在启动服务的那条命令上；
 * 基线脚本是另一个进程，读自己的 env 恒为空 ⇒ 会打印出一串「默认值」假象
 * （2026-10-24 冒烟里就出现过：实际 5.0MB/s，却打印 5.625MB/s）。
 */
let diagNet = null;
try {
  diagNet = await (await fetch(`${BASE}/api/diag`, { signal: AbortSignal.timeout(8000) })).json();
} catch {
  diagNet = null;
}
const g = diagNet?.guard ?? {};
console.log(
  `\n护栏（**服务端实际值**）：并发 ${g.maxConcurrent ?? '?'} · 单主机 ${g.maxPerHost ?? '?'} · ` +
    `带宽 ${g.maxBytesPerSec ?? '?'}${g.maxBytesPerSec ? `B/s（${Math.round((g.maxBytesPerSec * 8) / 1e6)}Mbps）` : ''} · ` +
    `体积上限 ${g.maxBodyBytes ? `${Math.round(g.maxBodyBytes / 1048576)}MB` : '?'}` +
    `${diagNet ? '' : '  ← ⚠️ 读不到 /api/diag，无法确认服务端护栏'}`,
);
console.log('\n===== 链覆盖（auto：按源自身入口能力选链）=====');
console.log(`  参与 ${results.length} · 跑搜索链 ${covS} · 跑发现链 ${covE} · 其中双链 ${covBoth} · 无入口 ${covNone}（⛔ 非故障，单列）`);

console.log('\n===== 分段通过率 =====');
for (const st of stages) {
  const pool = results.filter((r) => r[st]);
  const ok = pool.filter((r) => r[st].ok).length;
  console.log(`  ${st.padEnd(8)} ${String(ok).padStart(3)}/${String(pool.length).padEnd(3)} ${pool.length ? Math.round((ok / pool.length) * 100) : 0}%`);
}
if (covE) {
  console.log('\n===== 发现链通过率（home → detail → toc → content）=====');
  for (const st of ['home', 'detail', 'toc', 'content']) {
    const pool = results.filter((r) => r.explore?.[st]);
    const ok = pool.filter((r) => r.explore[st].ok).length;
    console.log(`  ${st.padEnd(8)} ${String(ok).padStart(3)}/${String(pool.length).padEnd(3)} ${pool.length ? Math.round((ok / pool.length) * 100) : 0}%`);
  }
  const noExplore = results.filter((r) => !r.explore).length;
  if (noExplore) console.log(`  （${noExplore} 个源未跑发现链：无 exploreUrl 或本次只跑搜索链）`);
}
/** 「跑到正文」= 该链四段全 ok（这才是用户视角的「源能用」） */
console.log('\n===== 全链路可用（四段全通）=====');
console.log(`  搜索链 ${fullS}/${results.filter((r) => r.content).length} · 发现链 ${fullE}/${results.filter((r) => r.explore?.content).length}`);
console.log(`  ★ 至少一条链可用：${okAny}/${results.length}（${results.length ? Math.round((okAny / results.length) * 100) : 0}%）`);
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
  const diag = diagNet ?? (await (await fetch(`${BASE}/api/diag`)).json());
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
