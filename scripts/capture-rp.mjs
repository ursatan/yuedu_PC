// 针对 RULE_PARSE 失败源采集完整错误（error + detail.input/rule）
import { readFileSync, writeFileSync } from 'node:fs';

const f = readFileSync(process.cwd() + '/probe-failures.json', 'utf8');
const rp = JSON.parse(f).filter((x) => x.error.startsWith('RULE_PARSE'));
const CONC = 6;
const queue = rp.slice();
const out = [];

async function worker() {
  while (queue.length) {
    const x = queue.shift();
    try {
      const body = { sourceId: x.id, action: x.action, keyword: '我的' };
      if (x.action === 'detail') {
        const s = await fetch('http://127.0.0.1:3000/api/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceId: x.id, action: 'search', keyword: '我的' }),
        }).then((r) => r.json());
        if (s.error) { out.push({ ...x, full: s.error, input: String(s.detail?.input ?? '') }); continue; }
        body.id = JSON.stringify(s.items?.[0]?.payload ?? {});
      }
      const r = await fetch('http://127.0.0.1:3000/api/run', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r2) => r2.json());
      out.push({ ...x, full: String(r.error ?? ''), input: String(r.detail?.input ?? '').slice(0, 300), rule: JSON.stringify(r.detail?.rule ?? '').slice(0, 250) });
    } catch (e) {
      out.push({ ...x, full: 'NET ' + String(e).slice(0, 60) });
    }
  }
}
await Promise.all(Array.from({ length: CONC }, () => worker()));
writeFileSync(process.cwd() + '/rp-detail.json', JSON.stringify(out, null, 2));
console.log('采完', out.length);
