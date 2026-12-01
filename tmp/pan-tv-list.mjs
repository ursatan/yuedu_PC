// 只读确认：列两盘 /TV 目录（不写、不删），用于验证「夸克堆文件 / 百度只剩一个」的现状
import fs from 'node:fs';

const cfg = JSON.parse(fs.readFileSync('data/tvbox-cookies.json', 'utf8'));
const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function jget(url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { _raw: t.slice(0, 200) }; }
}
async function jpost(url, headers, body) {
  const r = await fetch(url, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { _raw: t.slice(0, 200) }; }
}

async function quark() {
  const ck = String(cfg.byPan?.quark ?? '').trim();
  if (!ck) return console.log('[quark] 无 cookie，跳过');
  const H = { Cookie: ck, 'User-Agent': UA_PC, Referer: 'https://pan.quark.cn/' };
  const base = 'https://drive-pc.quark.cn/1/clouddrive';
  const root = await jget(`${base}/file/sort?pr=ucpro&fr=pc&uc_param_str=&pdir_fid=0&_page=1&_size=100&_fetch_sub_dirs=0&_sort=file_type:asc,updated_at:desc`, H);
  const rl = root?.data?.list ?? [];
  const tv = rl.find((x) => x?.file_name === 'TV' && (x?.dir === true || x?.file_type === 0));
  console.log('[quark] root code=', root.code, ' 条目=', rl.length, ' TV fid=', tv?.fid ? String(tv.fid).slice(0, 8) : '(未找到)');
  if (!tv?.fid) return;
  const d = await jget(`${base}/file/sort?pr=ucpro&fr=pc&uc_param_str=&pdir_fid=${encodeURIComponent(tv.fid)}&_page=1&_size=200&_fetch_sub_dirs=0&_sort=file_type:asc,updated_at:desc`, H);
  const list = d?.data?.list ?? [];
  console.log('[quark] /TV code=', d.code, ' 文件数=', list.length, ' total=', d?.metadata?._total ?? d?.data?.total ?? '?');
  for (const f of list.slice(0, 20)) {
    console.log('   -', f.file_name, ' size=', f.size, ' updated=', f.updated_at ? new Date(Number(f.updated_at)).toISOString() : '?');
  }
}

async function baidu() {
  const ck = String(cfg.byPan?.baidu ?? '').trim();
  if (!ck) return console.log('[baidu] 无 cookie，跳过');
  const H = { Cookie: ck, 'User-Agent': UA_PC, Referer: 'https://pan.baidu.com/disk/home' };
  const tv = await jget('https://pan.baidu.com/api/gettemplatevariable?clienttype=0&app_id=250528&web=1&fields=%5B%22bdstoken%22%5D', H);
  const bdstoken = tv?.result?.bdstoken ?? '';
  console.log('[baidu] bdstoken len=', bdstoken.length, ' errno=', tv?.errno);
  if (!bdstoken) return;
  const q = `dir=${encodeURIComponent('/TV')}&order=time&desc=1&start=0&limit=100&web=1&app_id=250528&bdstoken=${encodeURIComponent(bdstoken)}&channel=chunlei&clienttype=0`;
  const d = await jget(`https://pan.baidu.com/api/list?${q}`, H);
  const list = d?.list ?? [];
  console.log('[baidu] /TV errno=', d.errno, ' 文件数=', list.length);
  for (const f of list.slice(0, 20)) {
    console.log('   -', f.server_filename, ' size=', f.size, ' mtime=', f.server_mtime ? new Date(Number(f.server_mtime) * 1000).toISOString() : '?');
  }
}

await quark().catch((e) => console.log('[quark] 失败：', e.message));
await baidu().catch((e) => console.log('[baidu] 失败：', e.message));
