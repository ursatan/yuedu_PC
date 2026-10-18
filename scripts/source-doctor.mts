/**
 * `#521` **源医生 · 离线诊断底座**（P2 前置，不依赖 LLM）。
 *
 * 目的：把「199 个 search 失败源」这类模糊数字，变成**可执行的分类清单**——
 * 哪些是规则缺失、哪些是 JS 语法错、哪些是引擎能力缺口（L1 强留 / okhttp3 / JavaImporter），
 * 哪些只是模板写错。LLM 只在「有明确补丁形态」的类别上介入，不猜。
 *
 * 判据（与 `needsJavaBridgeL1` 同一实现，不复制）：
 *   npx tsx scripts/source-doctor.mts            → 控制台摘要
 *   npx tsx scripts/source-doctor.mts --write    → 另写 docs/ref/source-doctor-<date>.md
 *
 * 为什么离线：联网基线会撞 CF / 限流，结果不可复现；离线诊断对每个源都可复现，
 * 且能覆盖「还没跑到」的源。联网失败归因由 `#472` 基线另行提供。
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Script } from 'node:vm';
import { needsJavaBridgeL1 } from '../packages/core/src/selector/java-bridge.ts';

type RawSource = Record<string, unknown>;
type Kind = 'legado' | 'rss' | 'vod';
interface Src {
  name: string;
  id: string;
  url: string;
  raw: RawSource;
  from: 'imported' | 'book-482';
  kind: Kind;
}

/**
 * `#521` **先分流再诊断**（否则误报淹没有效信号）。
 *
 * 实测语料里其实是三种东西混在一起：
 *  · `legado` 书源（`bookSourceUrl` + `ruleSearch`/`ruleToc`）；
 *  · `rss` 源（`sourceUrl` + `ruleArticles`/`ruleTitle`，Lofter 就是这种）；
 *  · `vod` 影视配置（`apiUrl` + `name`，红牛/光速/豪华这 99 个）。
 * 拿书源的判据去量 RSS/VOD ⇒ 「bookSourceUrl 为空」「缺 chapterList」全是误报。
 */
function kindOf(raw: RawSource): Kind {
  if (raw['apiUrl']) return 'vod';
  if (raw['sourceUrl'] && (raw['ruleArticles'] || raw['ruleTitle'])) return 'rss';
  return 'legado';
}

const ROOT = resolve(import.meta.dirname, '..');
const IMPORTED = join(ROOT, 'data', 'imported-sources.json');
const BOOK_DIR = join(ROOT, 'data', 'sources', 'book-482');

function loadAll(): Src[] {
  const out: Src[] = [];
  if (existsSync(IMPORTED)) {
    const j = JSON.parse(readFileSync(IMPORTED, 'utf-8')) as { sources?: Array<Record<string, unknown>> };
    for (const s of j.sources ?? []) {
      const raw = (s['raw'] && typeof s['raw'] === 'object' ? s['raw'] : s) as RawSource;
      out.push({
        name: String(s['name'] ?? raw['bookSourceName'] ?? ''),
        id: String(s['id'] ?? ''),
        url: String(raw['bookSourceUrl'] ?? ''),
        raw,
        from: 'imported',
        kind: kindOf(raw),
      });
    }
  }
  if (existsSync(BOOK_DIR)) {
    for (const f of readdirSync(BOOK_DIR)) {
      if (!f.endsWith('.json')) continue;
      try {
        const raw = JSON.parse(readFileSync(join(BOOK_DIR, f), 'utf-8')) as RawSource;
        out.push({
          name: String(raw['bookSourceName'] ?? f),
          id: f,
          url: String(raw['bookSourceUrl'] ?? ''),
          raw,
          from: 'book-482',
          kind: kindOf(raw),
        });
      } catch {
        /* 单个坏文件不影响整体 */
      }
    }
  }
  // 去重：同一 (url, name) 只留一条（imported 优先）
  const seen = new Set<string>();
  return out.filter((s) => {
    const k = `${s.url}|${s.name}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const RULE_KEYS = [
  'ruleSearch',
  'ruleBookInfo',
  'ruleToc',
  'ruleContent',
  'ruleExplore',
  'ruleReview',
  'searchUrl',
  'exploreUrl',
  'jsLib',
  'loginCheckJs',
] as const;

/**
 * 递归收集**字符串叶子**（不 `JSON.stringify` 对象）。
 *
 * ★ 第一版把整个规则对象 `JSON.stringify` 再切 `@js:`，等于把后续字段、URL 选项尾巴
 * 都拼进 JS 片段 ⇒ 443 个「语法错误」全是误报。规则文本必须**逐字段、逐字符串**处理。
 */
function collectStrings(v: unknown, out: string[]): void {
  if (typeof v === 'string') {
    if (v) out.push(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) collectStrings(x, out);
    return;
  }
  if (v && typeof v === 'object') {
    for (const x of Object.values(v as Record<string, unknown>)) collectStrings(x, out);
  }
}

function fieldStrings(raw: RawSource): string[] {
  const out: string[] = [];
  for (const k of RULE_KEYS) collectStrings(raw[k], out);
  return out;
}

function textOf(raw: RawSource): string {
  return fieldStrings(raw).join('\n');
}

/**
 * 从**单个**规则字符串里抽可编译的 JS 片段。
 *
 * ★ 只收「**整串就是 JS**」的两种形态：
 *   ① `<js>…</js>` 完整块；
 *   ② 整个字段以 `@js:` 开头（`@js:` 之后全是 JS）。
 *
 * 不编译「URL 里中缀的 `@js:`」——那是「前缀 URL + JS 表达式」的混合规则，
 * 常带 `##` 分隔符与 `,{…}` 选项尾巴，直接 `new Function` 必然误报
 * （实测这会把 68 个正常源报成语法错误，狼来了比漏报更糟）。
 */
function jsChunksOf(one: string): string[] {
  const out: string[] = [];
  for (const m of one.matchAll(/<js>([\s\S]*?)<\/js>/g)) out.push(m[1] ?? '');
  const whole = one.trim();
  // `##` 是 Legado 的「分类/URL 分隔符」——含它的串是混合规则，不做语法判定（否则误报）
  if (whole.startsWith('@js:') && !whole.includes('##')) out.push(whole.slice(4));
  return out;
}

function jsChunks(raw: RawSource): string[] {
  const out: string[] = [];
  for (const one of fieldStrings(raw)) out.push(...jsChunksOf(one));
  return out.filter((s) => s.trim().length > 0);
}

function syntaxError(code: string): string {
  /**
   * ★ 编译前必须把 `{{…}}` 占位符替换成安全值：引擎（与 Legado）是**先做规则替换、再把
   * 结果交给 JS**，而占位符里常含双引号（`{{//link[@rel=\"alternate\"]/@href}}`）
   * ⇒ 直接编译必然误报 `missing ) after argument list`。
   */
  const src = code.trim().replace(/\{\{[\s\S]*?\}\}/g, 'x');
  if (!src) return '';
  /**
   * ★ **判定用 `new Function`（函数体语义），取行号才用 `vm.Script`**。
   *
   * 实测踩坑：`vm.Script` 把片段当**顶层脚本**，规则里常见的顶层 `return` 会报
   * `Illegal return statement`（引擎实际把它当函数体跑，那是合法的）⇒ 误报。
   * 所以先 `new Function` 判合法性；只有它失败时才用 `vm.Script` 的 stack 定位行号。
   */
  try {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function(src);
    return '';
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    try {
      new Script(src);
    } catch (e2) {
      const stack = e2 instanceof Error ? String(e2.stack ?? '') : '';
      const m = /evalmachine\.<anonymous>:(\d+)/.exec(stack);
      if (m) {
        const n = Number(m[1]);
        const line = src.split('\n')[n - 1] ?? '';
        return `${msg}｜第 ${n} 行：${line.trim().slice(0, 80)}`;
      }
    }
    return msg;
  }
}

type Code =
  | 'NO_URL'
  | 'NO_SEARCH'
  | 'NO_TOC_LIST'
  | 'NO_CONTENT_RULE'
  | 'JS_SYNTAX'
  | 'L1_LOCK'
  | 'UNSUPPORTED_API'
  | 'TPL_UNBALANCED'
  | 'SEARCH_NO_KEY';

interface Hit {
  code: Code;
  level: 'error' | 'warn' | 'info';
  source: string;
  detail: string;
}

const UNSUPPORTED: Array<[RegExp, string]> = [
  [/\bokhttp3\b/, 'okhttp3（Legado 的 OkHttp 桥，未实现）'],
  [/\bJavaImporter\b/, 'JavaImporter（with 作用域，P0-1b 未做）'],
  [/android\.graphics\.Bitmap/, 'Bitmap（原生图片编解码，未实现）'],
  [/java\.awt\b/, 'java.awt（桌面图形，未实现）'],
];

function diagnose(s: Src): Hit[] {
  const hits: Hit[] = [];
  const raw = s.raw;
  // `#521` VOD 影视配置不是书源，直接跳过（它的必填项是 apiUrl，另属播放器侧）
  if (s.kind === 'vod') return hits;
  if (s.kind === 'rss') {
    // RSS 源只查两件：sourceUrl 必填、ruleArticles 必填（其余字段与书源语义不同）
    if (!String(raw['sourceUrl'] ?? '').trim()) {
      hits.push({ code: 'NO_URL', level: 'error', source: s.name, detail: 'RSS 源缺 sourceUrl' });
    }
    if (!String(raw['ruleArticles'] ?? '').trim() && !String(raw['ruleTitle'] ?? '').trim()) {
      hits.push({ code: 'NO_TOC_LIST', level: 'warn', source: s.name, detail: 'RSS 源缺 ruleArticles' });
    }
    return hits;
  }
  const text = textOf(raw);
  const toc = (raw['ruleToc'] ?? {}) as Record<string, unknown>;
  const content = (raw['ruleContent'] ?? {}) as Record<string, unknown>;
  const search = (raw['ruleSearch'] ?? {}) as Record<string, unknown>;
  const searchUrl = String(raw['searchUrl'] ?? '');
  const exploreUrl = String(raw['exploreUrl'] ?? '');
  const kind = Number(raw['bookSourceType'] ?? 0);

  if (!s.url.trim()) hits.push({ code: 'NO_URL', level: 'error', source: s.name, detail: 'bookSourceUrl 为空' });
  if (!String(search['bookList'] ?? '').trim() && !searchUrl.trim()) {
    hits.push({ code: 'NO_SEARCH', level: 'warn', source: s.name, detail: '无 searchUrl 且 ruleSearch.bookList 为空' });
  }
  if (!String(toc['chapterList'] ?? '').trim() && !String(toc['chapterUrl'] ?? '').trim()) {
    hits.push({ code: 'NO_TOC_LIST', level: 'warn', source: s.name, detail: 'ruleToc 缺 chapterList 与 chapterUrl' });
  }
  // 文本源无正文规则 = 合法语义（章节链接即正文），但语料里多数是缺陷 ⇒ info 级
  if (kind === 0 && !String(content['content'] ?? '').trim()) {
    hits.push({ code: 'NO_CONTENT_RULE', level: 'info', source: s.name, detail: '文本源无 ruleContent.content（按「章节链接即正文」处理）' });
  }
  for (const code of jsChunks(raw)) {
    const err = syntaxError(code);
    if (err) {
      hits.push({
        code: 'JS_SYNTAX',
        level: 'error',
        source: s.name,
        detail: `${err.slice(0, 120)}｜片段头：${code.trim().slice(0, 60).replace(/\s+/g, ' ')}`,
      });
      break; // 一个源报一次，避免刷屏
    }
  }
  if (needsJavaBridgeL1(text)) {
    hits.push({ code: 'L1_LOCK', level: 'info', source: s.name, detail: '含未覆盖 Packages/JavaImporter，强制留 L1（主线程同步）' });
  }
  for (const [re, label] of UNSUPPORTED) {
    if (re.test(text)) {
      hits.push({ code: 'UNSUPPORTED_API', level: 'warn', source: s.name, detail: label });
      break;
    }
  }
  /**
   * 只报「**缺闭合**」（`{{` 多于 `}}`）。`}}` 多于 `{{` 是常态 —— JS 的块结尾、模板串、
   * 正则里到处是 `}}`（实测 226 个源误报，全是这种）。
   */
  const open = (text.match(/\{\{/g) ?? []).length;
  const close = (text.match(/\}\}/g) ?? []).length;
  if (open > close) {
    hits.push({ code: 'TPL_UNBALANCED', level: 'warn', source: s.name, detail: `{{ ${open} 个 / }} ${close} 个（缺闭合）` });
  }
  /**
   * `searchUrl` 无占位符才可疑。以下形态**不算**（都会误报）：
   *  · POST 搜索（关键词在 `body` 里，URL 固定）；
   *  · 用 `$keyword` / `${key}` 等非 `{{}}` 写法；
   *  · URL 里已有 `{{`（哪怕不是 key，也已参数化）。
   */
  const hasPost = typeof (raw['ruleSearch'] as Record<string, unknown> | undefined)?.['body'] === 'string' ||
    /\{\s*"method"\s*:\s*"POST"/i.test(searchUrl);
  if (searchUrl.trim() && !hasPost && !/[\{\$]/.test(searchUrl)) {
    hits.push({ code: 'SEARCH_NO_KEY', level: 'warn', source: s.name, detail: 'searchUrl 无任何占位符（疑似写死）' });
  }
  return hits;
}

const LEVEL_LABEL: Record<Hit['level'], string> = { error: '🔴 错误', warn: '🟡 可疑', info: '🔵 信息' };
const CODE_TITLE: Record<Code, string> = {
  NO_URL: '源地址为空',
  NO_SEARCH: '搜索不可用',
  NO_TOC_LIST: '目录规则缺失',
  NO_CONTENT_RULE: '正文规则为空（章节链接即正文）',
  JS_SYNTAX: 'JS 语法错误',
  L1_LOCK: '强制留 L1（主线程阻塞）',
  UNSUPPORTED_API: '使用未实现的 Java API',
  TPL_UNBALANCED: '模板占位符不配对',
  SEARCH_NO_KEY: '搜索 URL 无关键词占位',
};

const sources = loadAll();
const all: Hit[] = [];
for (const s of sources) all.push(...diagnose(s));

const byCode = new Map<Code, Hit[]>();
for (const h of all) {
  const list = byCode.get(h.code) ?? [];
  list.push(h);
  byCode.set(h.code, list);
}

const order: Code[] = [
  'JS_SYNTAX',
  'NO_URL',
  'NO_SEARCH',
  'NO_TOC_LIST',
  'UNSUPPORTED_API',
  'L1_LOCK',
  'TPL_UNBALANCED',
  'SEARCH_NO_KEY',
  'NO_CONTENT_RULE',
];

const kinds = sources.reduce<Record<Kind, number>>((m, x) => ((m[x.kind] += 1), m), { legado: 0, rss: 0, vod: 0 });
console.log(`源医生（离线）· 总数 ${sources.length}（legado ${kinds.legado} · rss ${kinds.rss} · vod ${kinds.vod}）`);
console.log('（只诊断 legado 书源与 rss；vod 影视配置跳过）');
for (const code of order) {
  const list = byCode.get(code) ?? [];
  if (!list.length) continue;
  const lv = list[0]!.level;
  console.log(`\n${LEVEL_LABEL[lv]} ${code} · ${CODE_TITLE[code]} ⇒ ${list.length} 个源`);
  for (const h of list.slice(0, 6)) console.log(`   · ${h.source} — ${h.detail}`);
  if (list.length > 6) console.log(`   … 另有 ${list.length - 6} 个`);
}

if (process.argv.includes('--write')) {
  // 本地日期（`toISOString` 是 UTC，凌晨会落到前一天）
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const out = join(ROOT, 'docs', 'ref', `source-doctor-${day}.md`);
  const lines: string[] = [
    `# 源医生 · 离线诊断（${day}）`,
    '',
    `> 自动生成：\`npx tsx scripts/source-doctor.mts --write\`。判据与引擎同一实现（\`needsJavaBridgeL1\`）。`,
    `> 源总数 **${sources.length}**（imported + book-482，按 url+name 去重）。`,
    '',
    '## 汇总',
    '',
    '| 类别 | 级别 | 数量 |',
    '|---|---|---|',
  ];
  for (const code of order) {
    const list = byCode.get(code) ?? [];
    if (!list.length) continue;
    lines.push(`| \`${code}\` ${CODE_TITLE[code]} | ${LEVEL_LABEL[list[0]!.level]} | **${list.length}** |`);
  }
  lines.push('', '## 明细', '');
  for (const code of order) {
    const list = byCode.get(code) ?? [];
    if (!list.length) continue;
    lines.push(`### \`${code}\` ${CODE_TITLE[code]}（${list.length}）`, '');
    for (const h of list) lines.push(`- **${h.source}** — ${h.detail}`);
    lines.push('');
  }
  writeFileSync(out, lines.join('\n'), 'utf-8');
  console.log(`\n已写入 ${out}`);
}
