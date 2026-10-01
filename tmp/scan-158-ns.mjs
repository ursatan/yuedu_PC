/** #158 量级：只放行「worker 与 L1 语义一致」的命名空间（Thread / System）后，多少源能从 L1 回到 worker */
import { readFileSync, readdirSync } from 'node:fs';
const HARD = /\bJavaImporter\b|\bBitmapFactory\b|\bCanvas\b|\bBitmap\b/;
const NARROW = /Packages\s*\.\s*java\s*\.\s*lang\s*\.\s*(?:Thread|System)\b/g;
const WIDE = /Packages\s*\.\s*java\s*\.\s*(?:lang\s*\.\s*(?:Thread|System|String|Integer)|util\s*\.\s*(?:ArrayList|HashMap|List|Map|Arrays|UUID|Base64))\b/g;
const dir = 'data/sources/book-482';
let total = 0, hard = 0, pkgOnly = 0, narrowOk = [], wideOkOnly = [];
for (const f of readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  let o; try { o = JSON.parse(readFileSync(dir + '/' + f, 'utf8')); } catch { continue; }
  total++;
  const text = [String(o.jsLib ?? ''), String(o.searchUrl ?? ''), String(o.exploreUrl ?? ''),
    String(o.loginUrl ?? ''), String(o.loginCheckJs ?? ''),
    ...Object.values(o.ruleSearch ?? {}), ...Object.values(o.ruleBookInfo ?? {}),
    ...Object.values(o.ruleToc ?? {}), ...Object.values(o.ruleContent ?? {}),
    ...Object.values(o.ruleExplore ?? {})].map(String).join('\n');
  if (HARD.test(text)) { hard++; continue; }
  if (!/\bPackages\s*\./.test(text)) continue;
  pkgOnly++;
  const narrowStripped = text.replace(NARROW, '__ok__');
  const wideStripped = text.replace(WIDE, '__ok__');
  const narrowSafe = !/\bPackages\s*\./.test(narrowStripped);
  const wideSafe = !/\bPackages\s*\./.test(wideStripped);
  if (narrowSafe) narrowOk.push(o.bookSourceName);
  else if (wideSafe) wideOkOnly.push(o.bookSourceName);
}
console.log('语料源数', total);
console.log('硬桥（JavaImporter/Bitmap/Canvas）→ 必须 L1：', hard, '源');
console.log('仅因 Packages. 被推回 L1：', pkgOnly, '源');
console.log('');
console.log('★ 窄白名单（只 Thread/System，语义逐项核实一致）可放行：', narrowOk.length, '源');
console.log('   ', narrowOk.join(' · '));
console.log('');
console.log('⚠️ 只有「宽白名单」才放行（成员集不一致，**不能放**）：', wideOkOnly.length, '源');
console.log('   ', wideOkOnly.join(' · '));
