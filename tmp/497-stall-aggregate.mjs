// #497 stall 数据聚合（stall-report.log + server.log）
import { readFileSync } from 'node:fs';

const files = ['data/stall-report.log', 'data/server.log'];
const stallRe = /\[stall\] stall ms=(\d+)(?: inflight=(.*))?/;
const recoverRe = /\[stall\] recover ms=(\d+)/;
const slowRe = /\[stall\] slow（循环仍活）(\w+):(\S+)@?(\d+)?s?/;

for (const f of files) {
  let text;
  try { text = readFileSync(f, 'utf-8'); } catch { continue; }
  const lines = text.split(/\r?\n/);
  const stalls = [];
  const recovers = [];
  const slows = [];
  for (const ln of lines) {
    const tsM = ln.match(/^\[(\d{4}-\d{2}-\d{2})T/);
    const day = tsM ? tsM[1] : '?';
    const s = ln.match(stallRe);
    if (s) { stalls.push({ day, ms: +s[1], inflight: s[2] || '' }); continue; }
    const r = ln.match(recoverRe);
    if (r) { recovers.push({ day, ms: +r[1] }); continue; }
    const sl = ln.match(slowRe);
    if (sl) { slows.push({ kind: sl[1], host: (sl[2] || '').split('/')[2] || sl[2] }); }
  }
  console.log(`\n########## ${f} ##########`);
  if (!stalls.length && !slows.length) { console.log('(无 stall 记录)'); continue; }
  console.log(`stall 事件: ${stalls.length} · recover: ${recovers.length} · slow行: ${slows.length}`);
  if (stalls.length) {
    console.log(`日期范围: ${stalls[0].day} ~ ${stalls[stalls.length-1].day}`);
    const byDay = {};
    for (const s of stalls) byDay[s.day] = (byDay[s.day] || 0) + 1;
    console.log('按天:', JSON.stringify(byDay));
    const mss = stalls.map(s => s.ms).sort((a, b) => a - b);
    const pct = p => mss[Math.min(mss.length - 1, Math.floor(mss.length * p))];
    console.log(`stall ms: min=${mss[0]} p50=${pct(0.5)} p90=${pct(0.9)} p99=${pct(0.99)} max=${mss[mss.length-1]}`);
    const buckets = { '5.0-5.5s': 0, '5.5-10s': 0, '10-30s?': 0 };
    for (const ms of mss) { if (ms < 5500) buckets['5.0-5.5s']++; else if (ms < 10000) buckets['5.5-10s']++; else buckets['10-30s?']++; }
    console.log('时长分布:', JSON.stringify(buckets));
    // inflight 归因
    let noInflight = 0; const actionCnt = {}; const kindCnt = {}; const ageCnt = {}; const srcCnt = {};
    for (const s of stalls) {
      if (!s.inflight) { noInflight++; continue; }
      const items = s.inflight.split(', ').filter(Boolean);
      const kinds = new Set(); const acts = new Set(); const ages = [];
      for (const it of items) {
        const m = it.match(/^(src|proxy|render):(\S+?) (@?(\d+)s)?$/);
        const m2 = it.match(/^(src):(.+?) (\w+)@(\d+)s$/);
        if (m2) {
          kinds.add('src'); acts.add(m2[3]); ages.push(+m2[4]);
          srcCnt[m2[2].slice(0, 40)] = (srcCnt[m2[2].slice(0, 40)] || 0) + 1;
        } else if (m) {
          kinds.add(m[1]);
          if (m[1] === 'proxy') { ages.push(+m[3] || 0); }
        } else { kinds.add('其他:' + it.slice(0, 30)); }
      }
      for (const k of kinds) kindCnt[k] = (kindCnt[k] || 0) + 1;
      for (const a of acts) actionCnt[a] = (actionCnt[a] || 0) + 1;
      for (const a of ages) {
        const b = a <= 2 ? '0-2s' : a <= 10 ? '3-10s' : a <= 30 ? '11-30s' : '30s+';
        ageCnt[b] = (ageCnt[b] || 0) + 1;
      }
    }
    console.log(`无 inflight 字段(旧版): ${noInflight}`);
    console.log('inflight 类别(按事件):', JSON.stringify(kindCnt));
    console.log('src 动作分布(按事件):', JSON.stringify(actionCnt));
    console.log('inflight 年龄分布:', JSON.stringify(ageCnt));
    const topSrc = Object.entries(srcCnt).sort((a, b) => b[1] - a[1]).slice(0, 12);
    console.log('top 源(出现次数):', JSON.stringify(topSrc));
  }
  if (slows.length) {
    const hostCnt = {};
    for (const s of slows) hostCnt[s.kind + ' ' + (s.host || '?')] = (hostCnt[s.kind + ' ' + (s.host || '?')] || 0) + 1;
    console.log('slow 明细 top:', JSON.stringify(Object.entries(hostCnt).sort((a, b) => b[1] - a[1]).slice(0, 8)));
  }
  if (recovers.length) {
    const rs = recovers.map(r => r.ms).sort((a, b) => a - b);
    const pct = p => rs[Math.min(rs.length - 1, Math.floor(rs.length * p))];
    console.log(`recover ms: p50=${pct(0.5)} p90=${pct(0.9)} max=${rs[rs.length-1]}`);
  }
}
