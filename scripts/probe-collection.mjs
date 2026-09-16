/**
 * 合集类源专项探测：search → detail 全链，抓完整错误（error + detail.input/rule/stack）。
 * 用法：node scripts/probe-collection.mjs
 */
const BASE = 'http://127.0.0.1:3000';
const KEYWORDS = ['我的', '剑', '系统'];

async function run(sourceId, action, body = {}) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...body }),
  });
  return r.json();
}

async function main() {
  const j = await (await fetch(`${BASE}/api/sources`)).json();
  const targets = j.sources.filter((s) => s.kind === 'legado' && /聚合|搜书/.test(s.name || ''));
  console.log('合集类目标:', targets.length, '个\n');
  const report = [];
  for (const s of targets) {
    const entry = { name: s.name || s.id, id: s.id, search: null, detail: null };
    // 搜索（多关键词重试）
    let items = null;
    for (const kw of KEYWORDS) {
      try {
        const r = await run(s.id, 'search', { keyword: kw });
        if (r.error) { entry.search = String(r.error).slice(0, 200) + (r.detail?.input ? ' | input: ' + JSON.stringify(r.detail.input).slice(0, 150) : ''); continue; }
        if (r.items?.length) { items = r.items; entry.search = `OK(${kw}, ${r.items.length}条)`; break; }
      } catch (e) { entry.search = 'NET ' + String(e).slice(0, 80); }
    }
    if (!items) {
      if (!entry.search) entry.search = '全部关键词 0 结果';
      report.push(entry);
      console.log('✗', entry.name, '→ search:', entry.search);
      continue;
    }
    // 详情（取前 2 条试）
    for (const it of items.slice(0, 2)) {
      try {
        const d = await run(s.id, 'detail', { id: JSON.stringify(it.payload ?? {}) });
        if (d.error) {
          entry.detail = String(d.error).slice(0, 200) + (d.detail?.input ? ' | input: ' + JSON.stringify(d.detail.input).slice(0, 200) : '') + (d.detail?.rule ? ' | rule: ' + JSON.stringify(d.detail.rule).slice(0, 250) : '');
        } else {
          entry.detail = `OK(${d.chapters?.length ?? 0}章)`;
          break;
        }
      } catch (e) { entry.detail = 'NET ' + String(e).slice(0, 80); }
    }
    const ok = entry.detail?.startsWith('OK');
    console.log((ok ? '✓' : '✗'), entry.name, '→ detail:', entry.detail ?? '未测');
    report.push(entry);
  }
  fs.writeFileSync('collection-probe.json', JSON.stringify(report, null, 2));
  console.log('\n明细已写入 collection-probe.json');
}
const fs = await import('node:fs');
main();
