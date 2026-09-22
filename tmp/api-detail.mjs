/**
 * 走服务端 HTTP 的「详情简介」探针（④⑤ 验收用）。
 *
 * 为什么不用进程内探针：简介类缺陷要看**服务端真实路径**（worker 池 + 会话 + 真实头），
 * 且服务端有 Cookie/连接护栏，站点限流时表现与用户看到的一致。
 *
 * 用法：node tmp/api-detail.mjs <源名关键词> [搜索关键词] [序号]
 */
const BASE = 'http://127.0.0.1:3000';
const want = process.argv[2] ?? '';
const kw = process.argv[3] ?? '剑';
const idx = Number(process.argv[4] ?? 0);

const api = async (body) => {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  return r.json();
};

const all = (await (await fetch(`${BASE}/api/sources`)).json()).sources ?? [];
const src = all.find((s) => String(s.name ?? '').includes(want));
if (!src) {
  console.log('找不到源:', want);
  process.exit(1);
}
console.log('源:', src.name, '|', src.id, '| kind =', src.kind);

const s = await api({ sourceId: src.id, action: 'search', keyword: kw });
const items = s.items ?? [];
console.log('搜索:', items.length, '| error:', s.error ?? '(无)');
if (!items[idx]) process.exit(0);

const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(items[idx].payload ?? items[idx]) });
console.log('详情 error:', d.error ?? '(无)', '| title =', JSON.stringify(d.title ?? null));
const sum = String(d.summary ?? '');
console.log('\n=== 简介（长度 ' + sum.length + '）===');
console.log(JSON.stringify(sum.slice(0, 300)));
const rich = /^\s*<(usehtml|md|useweb)>/i.test(sum);
console.log('富文本标记(usehtml/md/useweb):', rich);
console.log('含 HTML 标签（非富文本时应为 false）:', !rich && /<[a-zA-Z/][^>]*>/.test(sum));
console.log('含换行 \\n:', sum.includes('\n'), '| 换行数:', (sum.match(/\n/g) ?? []).length);
console.log('含 &nbsp;/&lrm; 等未解码实体:', /&(nbsp|lrm|emsp|thinsp|zwnj|zwj|#\d+|#x[0-9a-f]+);/i.test(sum));
