/**
 * `#257` **真数据**校验：把用户库里所有 `@js:` 净化规则跑一遍真语料。
 *
 * ## 为什么要这个（而不只是单测）
 * 单测用的是「照抄进测试的规则片段」；这条脚本用的是**用户库里一模一样的 21 条规则原文**
 * + **真实抓下来的章节/目录页文本**。它回答的是：**「本仓的实现能不能把这 21 条都跑通、不报错」**。
 *
 * ## 判据（★ = 防空转）
 *  A ★ 语料里必须真的**有中文正文**（否则「0 报错」是因为一个字都没匹配上，毫无意义）；
 *  B ★ 至少有一条 `@js:` 规则在这份语料上**真的命中了**（对应「有匹配的规则数 > 0」）；
 *  C ★ **0 条规则报错**（报错 = 该规则在真书上会被静默跳过）；
 *  D 逐条打印：命中与否 / 是否改动正文 / 是否退回原文。
 *
 * ## 跑法
 * ```bash
 * npx tsx scripts/probe-257-js-replace-corpus.mts
 * ```
 * ⚠️ **读的是库的副本**（复制到 `tmp/257/`），绝不打开用户库原件。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

import { applyReplaceRules } from '../apps/web/src/utils/replace-rules';
import type { ReplaceRule } from '@yuedu/core/contract';

const ROOT = process.cwd();
const TMP = join(ROOT, 'tmp', '257');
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

const jsRules = allRules.filter((r) => r.replacement.startsWith('@js:'));
console.log(`库里的净化规则 ${allRules.length} 条，其中 \`@js:\` ${jsRules.length} 条`);
const bodyRules = jsRules.filter((r) => r.scopeContent);
const titleRules = jsRules.filter((r) => r.scopeTitle);
console.log(`  作用于正文 ${bodyRules.length} 条 · 作用于标题 ${titleRules.length} 条`);

/* ---------------- 2. 语料：真实抓下来的页面 ---------------- */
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

const corpusFiles = [
  'data/sudugu-ch1.html', // 真实章节页（正文）
  'data/b4-chapter-dec.html',
  'data/biquge-book.html',
  'data/sudugu-book.html', // 书籍页（目录标题）
  'data/b4-dir-resp.txt', // 目录响应原文
];
const present = corpusFiles.filter((f) => existsSync(join(ROOT, f)));
const corpus = present.map((f) => textOf(join(ROOT, f))).join('\n');
const han = (corpus.match(/[\u4e00-\u9fff]/g) ?? []).length;
console.log(`语料 ${corpus.length} 字，其中汉字 ${han} 个（来自 ${present.length}/${corpusFiles.length} 个已抓页面）`);
if (present.length < corpusFiles.length) {
  console.log(
    `  ⚠️ 缺 ${corpusFiles.filter((f) => !present.includes(f)).join(' / ')}`
      + '（`data/*.html`、`data/*.txt` 是**未入库**的抓取产物 ⇒ 换一台机器要先抓回来，'
      + '否则下面 A 会如实红 —— 不是实现出了问题）',
  );
}

console.log('\n===== A/B 语料与规则的基本有效性 =====');
check(han > 1000, `A ★ 语料里真的有中文正文（汉字 ${han} 个）`);

console.log('\n===== D 逐条跑（正文 + 标题两条路径）=====');
let ranCount = 0;
let errorCount = 0;
const errors: string[] = [];

function runOne(rule: ReplaceRule, kind: 'content' | 'title'): { matched: boolean; changed: boolean; error: string | null } {
  try {
    const out = applyReplaceRules(corpus, [rule], kind === 'content' ? { trimLines: true } : { keepNonEmpty: true });
    return { matched: out.used.includes(rule.id), changed: out.text !== corpus.trim(), error: null };
  } catch (e) {
    return { matched: false, changed: false, error: String(e instanceof Error ? e.message : e) };
  }
}

for (const r of jsRules) {
  const kind = r.scopeContent ? 'content' : 'title';
  const res = runOne(r, kind);
  if (res.error) {
    errorCount += 1;
    errors.push(`${r.name}: ${res.error}`);
  }
  if (res.matched) ranCount += 1;
  const mark = res.error ? '💥' : res.matched ? '✅命中' : '·未命中';
  console.log(
    `  ${String(r.name).slice(0, 22).padEnd(24)} (${kind === 'content' ? '正文' : '标题'}) `
      + `enabled=${r.isEnabled ? 'Y' : 'n'} ${mark}${res.error ? ` ${res.error.slice(0, 90)}` : ''}`,
  );
}

console.log('\n===== B/C 结论 =====');
check(ranCount > 0, `B ★ 至少有一条 @js: 规则在这份语料上**真的命中**（命中 ${ranCount} 条）`);
check(errorCount === 0, `C ★ **0 条规则报错**（报错 ${errorCount} 条${errors.length ? '：' + errors.join(' | ') : ''}）`);
if (errorCount > 0) {
  console.log('\n  报错明细：');
  for (const e of errors) console.log('   -', e);
}

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
process.exitCode = fail ? 1 : 0;
