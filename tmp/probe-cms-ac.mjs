/**
 * 探针：api.xjzyapi.com（小鸡资源）的 ac 语义对照（纯 JS，直接用 node 跑）。
 *
 * 背景：用户报告「CMS 引擎分类获取失败」。实测该站语义与标准相反：
 *   · `ac=list`  → `{class:[38 条], code, limit, list:[20 条 vod], page, pagecount, total}`
 *   · `ac=class` → `{code, limit, list:[20 条 vod]}`（**没有 class**）
 * 我们的 `home()` 主请求是 `ac=class`，判「有 list 就算有内容」→ 不降级 → 分类为空。
 */
const B = 'https://api.xjzyapi.com/provide/vod/';
const cases = [
  ['分类候选1（ac=class）', '?ac=class'],
  ['分类候选2（ac=list）', '?ac=list'],
  ['列表（ac=videolist&t=15&pg=2）', '?ac=videolist&t=15&pg=2'],
  ['列表（ac=list&t=15&pg=2）', '?ac=list&t=15&pg=2'],
  ['搜索（ac=videolist&wd=李）', '?ac=videolist&wd=%E6%9D%8E'],
  ['搜索（ac=list&wd=李）', '?ac=list&wd=%E6%9D%8E'],
  ['详情（ac=detail&ids=106469）', '?ac=detail&ids=106469'],
];

for (const [label, qs] of cases) {
  const url = B + qs;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'Mozilla/5.0' } });
    const txt = await r.text();
    let cls = -1;
    let list = -1;
    let firstKeys = '';
    let firstId = '';
    try {
      const d = JSON.parse(txt);
      cls = Array.isArray(d.class) ? d.class.length : -1;
      const l = Array.isArray(d.list) ? d.list : null;
      list = l ? l.length : -1;
      if (l && l[0]) {
        firstKeys = Object.keys(l[0]).slice(0, 5).join(',');
        firstId = String(l[0].vod_id ?? l[0].type_id ?? '');
      }
    } catch {
      /* XML/HTML */
    }
    console.log(
      label.padEnd(30) +
        ' HTTP ' + r.status +
        ' t=' + String(Date.now() - t0).padStart(5) + 'ms' +
        ' len=' + String(txt.length).padStart(6) +
        ' class=' + String(cls).padStart(3) +
        ' list=' + String(list).padStart(3) +
        ' firstKeys=[' + firstKeys + '] firstId=' + firstId,
    );
  } catch (e) {
    console.log(label.padEnd(30) + ' 失败 ' + ((e && e.cause && e.cause.code) || (e && e.code) || ''));
  }
}
