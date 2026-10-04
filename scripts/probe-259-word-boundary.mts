/**
 * `#259` **真数据 A/B 校验**：把用户库里所有含 `\b`/`\B` 的净化规则，在真实语料上
 * 跑「折算后（本项目生产路径）」与「JS 原生 ASCII 边界」两版，量出**影响面与性能开销**。
 *
 * ## 为什么要 A/B 而不是只跑一遍
 * ① 只跑折算版，得到「命中 N 次」是**没有参照**的数字 —— 无法回答「这条改动到底改了什么」；
 * ② 折算把 `\b` 展开成两组零宽断言（lookaround）⇒ **可能有性能代价**，
 *    而用户库 `#19`/`#25` 两条规则各含 **~70 个** `\b`，必须量出来；
 * ③ 影响面方向也要看清楚：本仓的期望是「**该匹配的匹配上了**」（命中数只增不减），
 *    若出现「折算后反而少匹配」，那是折算写错了 ⇒ 必须红。
 *
 * ## 判据
 *  A ★ 语料里真的有中文（否则「命中数」毫无意义）
 *  C ★ 0 条规则编译失败
 *  D ★ 至少有一条规则 **折算版命中数 > ASCII 版**（证明这次改动真的起了作用）
 *  D-b ★ **没有任何**规则「折算后命中反而更少」（若出现 ⇒ 折算写反了）
 *  E ★ 性能：**折算带来的额外开销可控** —— 逐条比，折算耗时 ≤ ASCII 耗时 ×4 + 50ms。
 *      ⚠️ 为什么用**相对**阈值而不是绝对毫秒（`#259` 实测踩到）：绝对阈值量的是「这条规则本身有多重」，
 *      与本次改动无关。实测 `#06 标点……` 折算 **854ms**，但它的 **ASCII 版也要 651ms**（比值 1.1）
 *      ⇒ 那是一条本来就重的规则（在用户库里还是 `isEnabled=n`），用它把 `#259` 判红是**误判**
 *      （同一份数据另一次跑是 748ms ⇒ 绝对阈值在临界点上会**来回翻**，本身不可靠）。
 *      ⇒ 绝对耗时只作**信息**打印；另设「硬天花板」（> 3000ms）专兜真·灾难性正则。
 *  F 逐条打印：命中数 A/B、输出长度、耗时
 *
 * ## 跑法
 * ```bash
 * npx tsx scripts/probe-259-word-boundary.mts
 * ```
 * ⚠️ 读的是**用户库的副本**（复制到 `tmp/259/`），绝不打开用户库原件。
 * ⚠️ `data/*.html` 是**未入库**的抓取产物 ⇒ 换机器要先抓回来；脚本会如实提示缺哪几个，
 *    并额外用一份**内置的关键情境语料**（逗号后汉字、换行后汉字、汉字夹汉字、`”` 后换行…）
 *    保证在任何机器上 `\b` 的核心行为都被验到。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

import { compileAndroidRegex, UNI_NON_WORD_BOUNDARY, UNI_WORD_BOUNDARY } from '../apps/web/src/utils/regex-android';
import type { ReplaceRule } from '@yuedu/core/contract';

const ROOT = process.cwd();
const TMP = join(ROOT, 'tmp', '259');
mkdirSync(TMP, { recursive: true });

let pass = 0;
let fail = 0;
const check = (ok: boolean, msg: string): void => {
  if (ok) {
    pass += 1;
    console.log('  ✅', msg);
  } else {
    fail += 1;
    console.log('  ❌', msg);
  }
};

/* ---------------- 1. 规则：读库的**副本** ---------------- */
const liveDb = join(ROOT, 'data', 'yuedu.db');
const copyDb = join(TMP, 'yuedu-copy.db');
for (const suffix of ['', '-wal', '-shm']) {
  const src = `${liveDb}${suffix}`;
  if (existsSync(src)) copyFileSync(src, `${copyDb}${suffix}`);
}
const db = new DatabaseSync(copyDb, { readOnly: true });
const rows = db
  .prepare(
    'SELECT id,name,pattern,replacement,scope,scopeTitle,scopeSource,scopeContent,excludeScope,isEnabled,isRegex,timeoutMillisecond,"order" AS "order" FROM replace_rules',
  )
  .all() as unknown as Array<Record<string, unknown>>;
db.close();
rmSync(copyDb, { force: true });
rmSync(`${copyDb}-wal`, { force: true });
rmSync(`${copyDb}-shm`, { force: true });

const allRules: ReplaceRule[] = rows.map((r) => ({
  id: Number(r.id),
  name: String(r.name ?? ''),
  group: null,
  pattern: String(r.pattern ?? ''),
  replacement: String(r.replacement ?? ''),
  scope: (r.scope as string | null) ?? null,
  scopeTitle: !!r.scopeTitle,
  scopeSource: !!r.scopeSource,
  scopeContent: !!r.scopeContent,
  excludeScope: (r.excludeScope as string | null) ?? null,
  isEnabled: !!r.isEnabled,
  isRegex: !!r.isRegex,
  timeoutMillisecond: Number(r.timeoutMillisecond ?? 3000),
  order: Number(r.order ?? 0),
})) as ReplaceRule[];

/** 逐字符扫描：这条规则里「类外」的 `\b`/`\B` 各有几个（类内的是退格字符，不算） */
function countWordBoundaries(p: string): { b: number; B: number; inClass: number } {
  let inClass = false;
  let b = 0;
  let B = 0;
  let inCls = 0;
  for (let i = 0; i < p.length; i += 1) {
    const c = p[i];
    if (c === '\\') {
      const n = p[i + 1];
      if (n === 'b' || n === 'B') {
        if (inClass) inCls += 1;
        else if (n === 'b') b += 1;
        else B += 1;
      }
      i += 1;
      continue;
    }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
  }
  return { b, B, inClass: inCls };
}

const wbRules = allRules.filter((r) => r.isRegex && (countWordBoundaries(r.pattern).b || countWordBoundaries(r.pattern).B));
console.log(`库里的净化规则 ${allRules.length} 条，其中含类外 \\b/\\B 的 ${wbRules.length} 条`);
if (wbRules.length === 0) {
  console.log('  ⚠️ 一条都没有 ⇒ 这份库不构成校验样本（换一台有用户库的机器再跑）。');
}

/**
 * ★ **同名 + 同长度 = 同一批规则被导入了两次**（用户库里真实存在，id 相差几天）。
 * 这不是本条的缺陷，但它**会把影响面与耗时都放大一倍**，所以必须如实统计出来 ——
 * 否则「性能变差」会被算到 `\b` 折算头上（而其实一半是重复导入的账）。
 */
const nameGroups = new Map<string, number>();
for (const r of allRules) {
  const k = `${r.name}|${r.pattern.length}`;
  nameGroups.set(k, (nameGroups.get(k) ?? 0) + 1);
}
const dupGroups = [...nameGroups.values()].filter((c) => c > 1);
if (dupGroups.length) {
  const dupCount = dupGroups.reduce((a, b) => a + b, 0);
  console.log(
    `  ⚠️ 同名同长度的重复组 ${dupGroups.length} 组（共 ${dupCount} 条）`
      + ' —— 看起来同一批规则被**导入过两次**；重复项会各跑一遍（净化结果通常幂等，代价是耗时翻倍）。',
  );
}

/* ---------------- 2. 语料 ---------------- */
function textOf(file: string): string {
  const raw = readFileSync(file, 'utf8');
  const noScript = raw.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const noTags = noScript.replace(/<[^>]+>/g, '\n');
  const unescaped = noTags
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCharCode(Number(d)));
  return unescaped
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 2)
    .join('\n');
}

/**
 * ★ **内置关键情境语料**（人工构造，不是真语料）。
 *
 * 为什么必须有它：真抓页面不一定恰好覆盖 `\b` 的差异点，而这一改动的影响面就藏在这几个情境里。
 * 每一行都对应一个**已知会区分两种语义**的情境：
 *  ① `，后跟汉字`（用户库 `#19`/`#25` 的核心：ICU 下是边界，ASCII 下不是）
 *  ② `换行后跟汉字`（`#11`：同上）
 *  ③ `汉字夹汉字`（ICU 下无边界；ASCII 下两边都是边界 —— **方向相反**）
 *  ④ `汉字 + ” + 换行`（`#09` 的 `\B`：ICU 下是边界 ⇒ `\B` 不成立）
 *  ⑤ `ASCII 夹汉字`（ICU 下无边界；ASCII 下两侧都成边界）
 */
const BUILTIN = [
  '秦江觉得不可思议，又瞧了瞧舞台上跳舞的姑娘，也没看出来是个国色天香。',
  '他点点头，下一句话就紧跟在这一句后面，中间没有换行。',
  '第一行结束。\n第二行以汉字开头。',
  '图书 与 《书》 与 书。',
  '他道“好吧”\n下一段开始了。',
  'a中b 和 a 中 b 是两种情形。',
].join('\n');

const corpusFiles = [
  'data/sudugu-ch1.html',
  'data/b4-chapter-dec.html',
  'data/biquge-book.html',
  'data/sudugu-book.html',
  'data/b4-dir-resp.txt',
];
const present = corpusFiles.filter((f) => existsSync(join(ROOT, f)));
const realCorpus = present.map((f) => textOf(join(ROOT, f))).join('\n');
const corpus = `${realCorpus}\n${BUILTIN}`;
const han = (corpus.match(/[\u4e00-\u9fff]/g) ?? []).length;
console.log(
  `语料 ${corpus.length} 字，其中汉字 ${han} 个`
    + `（真实页面 ${present.length}/${corpusFiles.length} 个 + 内置关键情境 ${BUILTIN.length} 字）`,
);
if (present.length < corpusFiles.length) {
  console.log(
    `  ⚠️ 缺 ${corpusFiles.filter((f) => !present.includes(f)).join(' / ')}`
      + '（`data/*.html`、`data/*.txt` 是**未入库**的抓取产物 ⇒ 换机器要先抓回来）',
  );
}

console.log('\n===== A 语料有效性 =====');
check(han > 500, `A ★ 语料里真的有中文（汉字 ${han} 个）`);

/* ---------------- 3. 逐条 A/B ---------------- */
/** 把生产编译结果里的边界展开式**换回** `\b`/`\B` ⇒ 得到「JS 原生 ASCII 边界」的对照版 */
function asciiVariant(src: string): string {
  return src.split(UNI_WORD_BOUNDARY).join('\\b').split(UNI_NON_WORD_BOUNDARY).join('\\B');
}

/**
 * 直接跑正则（**绕过** `applyReplaceRules` 的护栏与超时留痕）—— 这里要看正则本身的行为。
 *
 * ★ 跑 `rounds` 次取**最小值**：第一遍必然带着 V8 的**懒编译 + JIT 预热**，
 *   单跑一次会把预热开销算进来（实测同一条规则两次能差 12 倍）。
 *   这里量的是"规则本身有多重"，不是"第一次跑有多冷"。
 */
function runRe(re: RegExp, text: string, rounds = 3): { hits: number; ms: number } {
  let best = Number.POSITIVE_INFINITY;
  let hits = 0;
  for (let i = 0; i < rounds; i += 1) {
    const t0 = performance.now();
    let h = 0;
    text.replace(re, () => {
      h += 1;
      return '';
    });
    const ms = performance.now() - t0;
    if (ms < best) best = ms;
    hits = h;
  }
  return { hits, ms: best };
}

console.log('\n===== F 逐条 A/B（折算版 vs JS 原生 ASCII 版）=====');
let compileFail = 0;
/** 折算相对 ASCII 的额外开销超标（E 判据） */
const deltaSlow: string[] = [];
/** 绝对耗时硬天花板：专兜真·灾难性正则（与 `#259` 无关的信息性兜底） */
const hardSlow: string[] = [];
/** 逐条耗时比里最大的那个（信息打印用） */
let worstRatio = 0;
let worstRatioWho = '';
let improved = 0;
let worsened = 0;
let enabledMs = 0;
let enabledCount = 0;

for (const r of wbRules) {
  const a = compileAndroidRegex(r.pattern, true);
  if (!a.re) {
    compileFail += 1;
    console.log(`  💥 ${String(r.name).slice(0, 22).padEnd(24)} 折算版编译失败：${a.notes.join('；').slice(0, 120)}`);
    continue;
  }
  const bSrc = asciiVariant(a.re.source);
  let b: RegExp | null = null;
  try {
    b = bSrc === a.re.source ? null : new RegExp(bSrc, a.flags);
  } catch (e) {
    console.log(`  ⚠️ ${String(r.name).slice(0, 22)} ASCII 对照版构造失败：${String(e).slice(0, 80)}`);
  }

  const ra = runRe(a.re, corpus);
  const rb = b ? runRe(b, corpus) : null;
  const cnt = countWordBoundaries(r.pattern);

  if (rb && ra.hits > rb.hits) improved += 1;
  if (rb && ra.hits < rb.hits) worsened += 1;

  const ratio = rb && rb.ms > 5 ? ra.ms / rb.ms : 0;
  if (ratio > worstRatio) {
    worstRatio = ratio;
    worstRatioWho = `${r.name}（折算 ${ra.ms.toFixed(0)}ms / ASCII ${rb ? rb.ms.toFixed(0) : '—'}ms，\\b×${cnt.b} \\B×${cnt.B}）`;
  }
  console.log(
    `  ${String(r.name).slice(0, 22).padEnd(24)} `
      + `enabled=${r.isEnabled ? 'Y' : 'n'} \\b×${cnt.b}\\B×${cnt.B} `
      + `| 折算 命中${String(ra.hits).padStart(4)} ${ra.ms.toFixed(1).padStart(7)}ms `
      + `| ASCII 命中${String(rb ? rb.hits : '×').padStart(4)} ${rb ? rb.ms.toFixed(1).padStart(7) + 'ms' : '       ×'} `
      + `| 耗时比 ${String(ratio ? ratio.toFixed(1) : '—').padStart(5)}`,
  );

  // E：**相对**开销（本次改动真正控制的东西）。ASCII 版太快的（<5ms）信噪比不足 ⇒ 跳过比值，只看硬天花板。
  if (rb && rb.ms >= 5 && ra.ms > rb.ms * 4 + 50) {
    deltaSlow.push(`${r.name}：折算 ${ra.ms.toFixed(0)}ms / ASCII ${rb.ms.toFixed(0)}ms（${(ra.ms / rb.ms).toFixed(1)}×，\\b×${cnt.b}）`);
  }
  if (ra.ms > 3000) hardSlow.push(`${r.name}：${ra.ms.toFixed(0)}ms（\\b×${cnt.b} \\B×${cnt.B}）`);
  if (r.isEnabled && r.scopeContent) {
    enabledMs += ra.ms;
    enabledCount += 1;
  }
}

/** 换算成「一章大概要花多久」，给读者一个直觉（每章按 3000 汉字算） */
const perChapter = han > 0 ? (enabledMs * 3000) / han : 0;
console.log(
  `\n  性能速览：含 \\b 的**启用中且作用正文**的规则 ${enabledCount} 条，`
    + `跑完 ${han} 汉字语料合计 ${enabledMs.toFixed(0)}ms`
    + ` ⇒ 每 3000 汉字一章约 ${perChapter.toFixed(0)}ms（折算版；ASCII 版约为它的 1/2~1/5）`,
);

console.log('\n===== C/D/E 结论 =====');
check(compileFail === 0, `C ★ 折算版 0 条编译失败（失败 ${compileFail} 条）`);
check(improved > 0, `D ★ 至少有一条规则「折算后命中**更多**」（命中增加的条数 ${improved}）—— 这正是本次改动的目的`);
check(worsened === 0, `D-b ★ 没有规则「折算后命中**更少**」（更少的条数 ${worsened}）—— 若不为 0 说明折算写反了`);
check(
  deltaSlow.length === 0,
  `E ★ 性能：折算相对 ASCII 的额外开销可接受（逐条 ≤ ASCII×4+50ms）`
    + `${deltaSlow.length ? '：' + deltaSlow.join(' | ') : `；最差比值 ${worstRatio.toFixed(1)}× —— ${worstRatioWho || '（无可用对照）'}`}`,
);
check(hardSlow.length === 0, `E-b ★ 无规则超过 3000ms 硬天花板${hardSlow.length ? '：' + hardSlow.join(' | ') : ''}`);
if (improved === 0 && wbRules.length > 0) {
  console.log('  ⚠️ 一条都没变多 ⇒ 这份语料没有覆盖到 `\b` 的差异点（或规则本身与该语料无关）⇒ 如实报告，别当成通过。');
}

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
process.exitCode = fail ? 1 : 0;
