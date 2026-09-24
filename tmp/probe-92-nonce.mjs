/**
 * #92 取证：腾讯漫画正文 `nonce=eval(nonce)` 到底 eval 了什么？
 *
 * 规则（544 字符，**自身不含 `document`**）：
 *   data  = result.match(/DATA = '(.*?)'/)[1];
 *   nonce = result.match(/<script>\s*window.*?=(.*?)\s*<\/script>/)[1];
 *   nonce = eval(nonce);   ← ★ 报错「document is not defined」就在这一步
 *
 * 假设：页面里 `window.xxx = <RHS>` 的 RHS 自带 `document.xxx`，
 * eval 到它才抛错 —— 若成立，缺的是**沙箱的 `document` 桩**（挂账 #92 原判）。
 * 本探针把两个正则的真实捕获结果打出来验证，不猜。
 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';

const url = process.argv[2] ?? 'https://ac.qq.com/ComicView/index/id/645164/cid/1';
const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
const html = await r.text();
console.log(`GET ${url}\n  HTTP ${r.status} | ${html.length} 字符`);

const mData = html.match(/DATA = '(.*?)'/);
console.log(`\n① DATA 捕获：${mData ? `成功，${mData[1].length} 字符` : '★ 未命中'}`);

const reNonce = /<script>\s*window.*?=(.*?)\s*<\/script>/;
const mNonce = html.match(reNonce);
console.log(`② nonce 正则 /<script>\\s*window.*?=(.*?)\\s*<\\/script>/：${mNonce ? '命中' : '★ 未命中'}`);
if (mNonce) {
  const nonce = mNonce[1];
  console.log(`   捕获长度 ${nonce.length}；含 document: ${nonce.includes('document')}；含 window: ${nonce.includes('window')}`);
  console.log(`   原文前 300 字符：\n     ${nonce.slice(0, 300).replace(/\n/g, '\\n')}`);
  // 用与规则一致的 eval 语义试跑（拿语法/引用错误的原文）
  try {
    // eslint-disable-next-line no-eval
    const v = eval(nonce);
    console.log(`   → 直接 eval（Node 环境）成功，类型 ${typeof v}，值 ${JSON.stringify(v).slice(0, 80)}`);
  } catch (e) {
    console.log(`   → 直接 eval（Node 环境）抛错：${String(e.message).slice(0, 160)}`);
  }
} else {
  // 放宽：看页面里所有 <script> 开头形态，判断站点是否改版
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]{0,120})/g)].map((m) => m[1].replace(/\s+/g, ' ').trim()).slice(0, 6);
  console.log('   页面 <script> 前几段：');
  for (const s of scripts) console.log(`     · ${s.slice(0, 110)}`);
}

console.log('\n③ 全页 window.*= 出现的形态（前 5 处）：');
let n = 0;
for (const m of html.matchAll(/window\.[A-Za-z_$][\w$]*\s*=/g)) {
  if (++n > 5) break;
  const at = m.index ?? 0;
  console.log(`   · ${html.slice(at, at + 120).replace(/\s+/g, ' ')}`);
}
