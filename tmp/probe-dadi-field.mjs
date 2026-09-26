/** 确认「大地资源」的集地址字段名，以及 detail 兜底该请求哪个端点 */
const BASE = 'https://dadiapi.com/feifei2/';
const ID = '250796';

const show = (label, t) => {
  const j = JSON.parse(t);
  const d0 = j.data?.[0] ?? j.list?.[0] ?? {};
  const playFields = Object.keys(d0).filter((k) => /play|url/i.test(k) && /m3u8|mp4|\.flv|\$/.test(String(d0[k])));
  console.log(`\n${label}`);
  console.log('  首项全部键:', Object.keys(d0).join(','));
  console.log('  含播放地址的字段:', playFields.join(',') || '（无）');
  for (const k of playFields) console.log(`   ${k} =`, String(d0[k]).slice(0, 200));
};

for (const q of [`?ac=videolist&ids=${ID}`, `?ac=videolist&wd=${encodeURIComponent('斗罗')}&pg=1`]) {
  try {
    const r = await fetch(BASE + q, { signal: AbortSignal.timeout(20000) });
    show(`${q.slice(0, 60)} → HTTP ${r.status}`, await r.text());
  } catch (e) {
    console.log(q, '失败:', String(e?.message ?? e).slice(0, 60));
  }
}
