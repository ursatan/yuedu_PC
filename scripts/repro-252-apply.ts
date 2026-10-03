/**
 * `#252` 净化截断复现（**直接调本仓真实内核**，不自己照抄一遍口径）。
 *
 * 跑法：npx tsx scripts/repro-252-apply.ts
 *
 * 输出：每章「原文 → 逐条规则后的长度」，把吃字的那条点名。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ReplaceRule } from '@yuedu/core/contract';
import { applyReplaceRules, effectiveRules } from '../apps/web/src/utils/replace-rules';
import { compileAndroidRegex } from '../apps/web/src/utils/regex-android';

const TMP = path.resolve('tmp/repro-252');
const rules = JSON.parse(fs.readFileSync(path.join(TMP, 'rules.json'), 'utf8')) as ReplaceRule[];
const book = JSON.parse(fs.readFileSync(path.join(TMP, 'book.json'), 'utf8'));
const ctx = { name: book.name, origin: book.origin };

const contentRules = effectiveRules(rules, 'content', ctx);
console.log(`书：${book.name} · 源 ${book.origin}`);
console.log(`对正文生效的规则：${contentRules.length} 条（启用 ${rules.filter((r) => r.isEnabled).length} / 共 ${rules.length}）`);

/** 统计每条规则「经 `#252` 折算后能不能编译」（编译失败 = 静默失效，必须点名） */
let bad = 0;
for (const r of contentRules) {
  if (!compileAndroidRegex(r.pattern, !!r.isRegex).re) bad += 1;
}
console.log(`其中折算后仍**编译失败**（⇒ 整条被跳过）：${bad} 条`);

for (const idx of ['1', '3', '8']) {
  const f = path.join(TMP, `ch-${idx}.txt`);
  if (!fs.existsSync(f)) continue;
  const raw = fs.readFileSync(f, 'utf8');
  console.log(`\n===== 第 ${Number(idx) + 1} 章（ch-${idx}.txt）原文 ${raw.length} 字 =====`);
  // 逐条跑（复现 store.applyContent 的口径：join('\n') → 替换 → split('\n')）
  let cur = raw;
  for (const r of contentRules) {
    if (!r.pattern) continue;
    let next: string;
    try {
      const re = new RegExp(r.pattern, 'g');
      next = cur.replace(re, r.replacement);
    } catch {
      console.log(`  X ord=${r.order} 「${r.name}」 编译失败 ⇒ 跳过`);
      continue;
    }
    const d = next.length - cur.length;
    if (d !== 0) console.log(`  ${d < 0 ? '删' : '增'} ${String(d).padStart(6)} 字  ord=${r.order} 「${r.name}」  (${cur.length} → ${next.length})`);
    cur = next;
  }
  const out = applyReplaceRules(raw, contentRules, { trimLines: true });
  console.log(`  ⇒ 内核结果 ${out.text.length} 字（保留 ${((out.text.length / raw.length) * 100).toFixed(1)}%）· 段数 ${raw.split('\n').length} → ${out.text.split('\n').length}`);
  if (out.text.length < raw.length * 0.6) {
    console.log('  ★★ 截断复现：剩余正文预览 ⇒ ' + JSON.stringify(out.text.slice(0, 160)));
  }
}
