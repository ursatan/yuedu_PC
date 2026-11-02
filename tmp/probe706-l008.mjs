// 定位 4 条源 exploreUrl 里「L001 已修但 L008 仍在」的剩余语法错（V8 编译位置）。
import vm from 'node:vm';
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const db = new DatabaseSync('data/yuedu.db', { readOnly: true });
const ids = ['https___asgportal.kkyd.cn', 'https___xgmf.zuanqianyi.com', 'https___www.zongheng.com___zhbyjm7783', 'https___fapi.fanxxs.com'];
for (const id of ids) {
  const r = db.prepare('SELECT name,raw FROM sources WHERE id=?').get(id);
  const raw = JSON.parse(r.raw);
  let code = String(raw.exploreUrl || '');
  code = code.replace(/^@js:/, '').replace(/<\/?js>/g, '');
  try {
    new vm.Script(code, { filename: id });
    console.log('===', r.name, 'OK');
  } catch (e) {
    console.log('===', r.name, '=>', e.message);
    const m = /:(\d+)\n/.exec(String(e.stack));
    if (m) {
      const ln = Number(m[1]);
      const lines = code.split('\n');
      console.log(` line ${ln}:`, (lines[ln - 1] || '').trim().slice(0, 160));
    }
    console.log(' stack', String(e.stack).split('\n')[1] || '');
  }
}
