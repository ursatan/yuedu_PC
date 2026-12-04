/**
 * `#891` TVBox 导入展开的用例。
 *
 * 锁四件事：
 *  ① JSONC（`//` 注释）的配置能被导入 —— 语料四成是这种，严格 JSON 必失败；
 *  ② **一份配置展开成 N 条**，并按运行时拆成 `maccms`（type 0/1）与 `tvbox`（其余）；
 *  ③ 格式识别里 **tvbox 必须优先于 maccms**（否则 TVBox 站点会被 CMS 引擎抢走）；
 *  ④ 去重与多仓提示 —— 语料多仓之间 90.3% 重复，不去重列表会爆。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectImportFormat, parseImportText } from '../importer';

const CONFIG = `//公众号【示例】仅用于测试
//第二行注释也要能被吃掉
{
  "name": "示例仓",
  "sites": [
    { "key": "cms1", "name": "CMS 甲", "type": 1, "api": "https://a.example/api.php/provide/vod/" },
    { "key": "cms0", "name": "XML 乙", "type": 0, "api": "https://b.example/api.php/provide/vod/" },
    { "key": "jar1", "name": "Jar 丙", "type": 3, "api": "csp_Demo", "ext": "{\\"site\\":\\"x\\"}" },
    { "key": "js1", "name": "JS 丁", "type": 3, "api": "https://c.example/spider/x.js" },
    { "key": "cms1", "name": "CMS 甲（重复）", "type": 1, "api": "https://a.example/api.php/provide/vod/" }
  ]
}`;

test('JSONC 配置能导入（四成语料是这种形态）', () => {
  const r = parseImportText(CONFIG);
  assert.equal(r.format, 'tvbox');
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  assert.ok(r.rows.length > 0);
});

test('一份配置展开成 N 条，并按运行时拆分 kind', () => {
  const r = parseImportText(CONFIG);
  const cms = r.rows.filter((x) => x.kind === 'maccms');
  const tvbox = r.rows.filter((x) => x.kind === 'tvbox');

  assert.equal(cms.length, 2, 'type 0/1 投影成 maccms');
  assert.equal(tvbox.length, 2, 'jar/js 入 tvbox');

  const first = cms.find((x) => x.name === 'CMS 甲');
  const raw = first?.raw as Record<string, unknown>;
  assert.equal(raw['apiUrl'], 'https://a.example/api.php/provide/vod/');
  assert.equal(raw['format'], 'json', 'type 1 → json');

  const xml = cms.find((x) => x.name === 'XML 乙');
  assert.equal((xml?.raw as Record<string, unknown>)['format'], 'xml', 'type 0 → xml（不能靠 api 推断）');
});

test('派生到 tvbox 的站点带 warehouse（多仓折叠用）', () => {
  const r = parseImportText(CONFIG);
  const jar = r.rows.find((x) => x.name === 'Jar 丙');
  assert.equal((jar?.raw as Record<string, unknown>)['warehouse'], '示例仓');
});

test('同 key 的重复站点只留一条（上游 normalizeConfig 语义：后者不覆盖前者）', () => {
  const r = parseImportText(CONFIG);
  assert.equal(r.rows.length, 4, '5 条站点里 1 条同 key 被上游归一化丢掉');
  const names = r.rows.map((x) => x.name);
  assert.ok(names.includes('CMS 甲'), '保留先出现的那条');
  assert.ok(!names.includes('CMS 甲（重复）'), '后出现的同 key 被忽略');
});

test('同 api 不同 key 的两条都保留（同一 CMS 接口挂两条线路名是合法的）', () => {
  const r = parseImportText(
    '{"sites":[' +
      '{"key":"line-a","name":"线路A","type":1,"api":"https://a/api.php/provide/vod/"},' +
      '{"key":"line-b","name":"线路B","type":1,"api":"https://a/api.php/provide/vod/"}' +
      ']}',
  );
  assert.equal(r.rows.length, 2, '不能按 api 合并，否则用户丢了一条线路');
});

test('分诊计数：与 rows 的拆分一致，且各类相加等于总数', () => {
  const r = parseImportText(CONFIG);
  const t = r.triage;
  assert.ok(t, 'tvbox 导入必须给分诊计数');
  assert.equal(t.total, 4, '去重后的站点数');
  assert.equal(t.cms, 2);
  assert.equal(t.js, 1);
  assert.equal(t.jar, 1);
  assert.equal(t.ready, 2, '只有两条 CMS 现在就能跑');
  const sum = t.cms + t.js + t.py + t.jar + t.local + t.unknown;
  assert.equal(sum, t.total);
});

test('多仓清单（urls）不在这里展开，而是引导去「订阅导入」', () => {
  const r = parseImportText('{"urls":[{"url":"https://a.example/api.json","name":"甲仓"}]}');
  assert.equal(r.format, 'tvbox');
  assert.equal(r.rows.length, 0);
  assert.match(r.hint ?? '', /订阅/);
});

test('只贴单条站点也收', () => {
  const r = parseImportText('{"key":"solo","name":"单条","type":3,"api":"csp_Solo"}');
  assert.equal(r.format, 'tvbox');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]?.kind, 'tvbox');
});

test('★ 单条 type=3 但 api 是可直连 HTTP CMS：投影成 maccms，不再当 jar 判死', () => {
  const r = parseImportText(
    '{"key":"solo-cms","name":"单条直连","type":3,"api":"https://a.example/api.php/provide/vod/"}',
  );
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]?.kind, 'maccms');
  assert.equal((r.rows[0]?.raw as Record<string, unknown>)['apiUrl'], 'https://a.example/api.php/provide/vod/');
});

test('配置里 type=3 的 HTTP CMS 也被拆分到 maccms', () => {
  const r = parseImportText(
    '{"name":"混合仓","sites":[' +
      '{"key":"http3","name":"三型直连","type":3,"api":"https://a.example/api.php/provide/vod/"},' +
      '{"key":"jar3","name":"三型类名","type":3,"api":"csp_Demo"}' +
      ']}',
  );
  const cms = r.rows.filter((x) => x.kind === 'maccms');
  const tvbox = r.rows.filter((x) => x.kind === 'tvbox');
  assert.equal(cms.length, 1);
  assert.equal(cms[0]?.name, '三型直连');
  assert.equal(tvbox.length, 1);
  assert.equal(tvbox[0]?.name, '三型类名');
});

test('`#941` 未命中标准 jar 的 Guard 源：明确跳过并留原因（不再报「缺 jar」）', () => {
  const r = parseImportText('{"key":"guard","name":"加固源","type":3,"api":"csp_DemoGuard"}');
  assert.equal(r.rows.length, 0);
  assert.equal(r.skipped, 1);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.reason, /ARM 加固实现.*PC 不支持/);
  assert.doesNotMatch(r.errors[0]!.reason, /缺 jar/);
});

test('`#941` 17 条 Guard 命中映射：改写成标准类并指向标准 jar', () => {
  const r = parseImportText(
    JSON.stringify({
      name: '王二小',
      spider: 'http://oss.example/arm.jpg;md5;e6f918b56ed581000d9c5e2c12fc4771',
      sites: [
        { key: 'db', name: '豆瓣', type: 3, api: 'csp_NewDouBanGuard' },
        { key: 'bili', name: '哔哩', type: 3, api: 'csp_BiliGuard' },
        { key: 'dsx', name: '大师兄', type: 3, api: 'csp_WexAppV7Guard', ext: '{"config":"AppV7Dsx"}' },
        { key: 'fz', name: '粉猪', type: 3, api: 'csp_WexAppV7Guard', ext: '{"config":"AppV7Fz"}' },
        { key: 'bobo', name: '波波', type: 3, api: 'csp_WexAiBoBoGuard' },
      ],
    }),
  );
  const byName = new Map(r.rows.map((x) => [x.name, x.raw as Record<string, unknown>]));
  assert.equal(byName.get('豆瓣')?.['api'], 'csp_Douban');
  assert.equal(byName.get('哔哩')?.['api'], 'csp_Bili');
  assert.equal(byName.get('大师兄')?.['api'], 'csp_DaShiXiong');
  assert.match(String(byName.get('豆瓣')?.['jar']), /tan2\.php$/);
  assert.match(String(byName.get('大师兄')?.['jar']), /tan2\.php$/);
  assert.ok(!byName.has('粉猪'), 'WexAppV7 只有大师兄那条命中');
  assert.ok(!byName.has('波波'));
  assert.equal(r.skipped, 2);
  assert.equal(r.triage?.total, 5);
  assert.equal(r.triage?.jar, 3);
  assert.equal(r.triage?.skipped, 2);
  assert.equal(r.rows[0]?.runtime, 'jar', '预览逐项标注实际运行时');
});

test('格式识别：tvbox 优先于 maccms（TVBox 站点也含 api，会被 CMS 判据抢走）', () => {
  assert.equal(detectImportFormat({ key: 'k', type: 3, api: 'csp_X' }), 'tvbox');
  assert.equal(detectImportFormat({ sites: [] }), 'tvbox');
  // 纯 CMS 源（有 apiUrl、无 type）仍然判 maccms
  assert.equal(detectImportFormat({ apiUrl: 'https://a/api.php/provide/vod/' }), 'maccms');
});

test('blocked 站点不入库，只给原因（不让用户以为「导入成功了」）', () => {
  const r = parseImportText(
    '{"sites":[{"key":"bad","name":"本地包源","type":3,"api":"clan://localhost/x.jar"}]}',
  );
  assert.equal(r.rows.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!.reason, /本地包|无法/);
});

test('空 api 的站点也不会变成一条空源', () => {
  const r = parseImportText('{"sites":[{"key":"empty","name":"空","type":3,"api":""}]}');
  assert.equal(r.rows.length, 0);
  assert.ok(r.errors.length >= 1);
});

/* ---------------- 按线路分组（#892） ---------------- */

test('TVBox 站点分组 = 配置名（单仓）/ 线路名（多仓展开已带 warehouse）', () => {
  const r = parseImportText(
    JSON.stringify({
      name: '唐门安卓接口',
      sites: [{ key: 'a', name: '站点A', type: 3, api: 'csp_A' }],
    }),
    { format: 'tvbox' },
  );
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]?.kind, 'tvbox');
  assert.equal(r.rows[0]?.group, '唐门安卓接口', '单仓导入按配置名分组');
});

test('多仓展开的站点：warehouse（线路名）优先于配置名', () => {
  const r = parseImportText(
    JSON.stringify({
      name: '根配置',
      sites: [{ key: 'a', name: '站点A', type: 3, api: 'csp_A', warehouse: 'Noimank · 多仓' }],
    }),
    { format: 'tvbox' },
  );
  assert.equal(r.rows[0]?.group, 'Noimank · 多仓');
});

test('用户显式 defaultGroup 会让位给线路分组（用户口径：按线路分）', () => {
  const r = parseImportText(
    JSON.stringify({ name: '某线路', sites: [{ key: 'a', name: 'A', type: 3, api: 'csp_A' }] }),
    { format: 'tvbox', defaultGroup: '手动分组' },
  );
  assert.equal(r.rows[0]?.group, '某线路', 'warehouse/配置名优先于 defaultGroup');
});

test('`#919` 启用仓库的强制分组：线路名覆盖配置名，并写进 raw', () => {
  const r = parseImportText(
    JSON.stringify({ name: '配置里的名字', sites: [{ key: 'a', name: 'A', type: 3, api: 'csp_A' }] }),
    { format: 'tvbox', group: '影视仓' },
  );
  assert.equal(r.rows[0]?.group, '影视仓');
  const raw = r.rows[0]?.raw as Record<string, unknown>;
  assert.equal(raw['group'], '影视仓', '分组必须落 raw，否则源管理页看不到');
});

test('`#919` 强制分组同样覆盖 CMS 投影行', () => {
  const r = parseImportText(
    JSON.stringify({ name: '配置里的名字', sites: [{ key: 'c', name: 'CMS', type: 1, api: 'https://c.example/api.php/provide/vod/' }] }),
    { format: 'tvbox', group: '影视仓2' },
  );
  assert.equal(r.rows[0]?.group, '影视仓2');
  assert.equal((r.rows[0]?.raw as Record<string, unknown>)['group'], '影视仓2');
});

test('CMS 投影行也按线路分组（warehouse 不丢）', () => {
  const r = parseImportText(
    JSON.stringify({
      name: '唐门安卓接口',
      sites: [{ key: 'ff', name: '🍀┃非凡┃资源', type: 1, api: 'http://ffzy5.tv/api.php/provide/vod' }],
    }),
    { format: 'tvbox' },
  );
  const row = r.rows[0];
  assert.equal(row?.kind, 'maccms', 'type=1 应投影成 maccms');
  assert.equal(row?.group, '唐门安卓接口', '投影行不能掉进「未分组」');
});

/* ---------------- 直播源（#914） ---------------- */

test('TVBox 配置的 lives 段保留并带出（不再舍弃）', () => {
  const r = parseImportText(
    JSON.stringify({
      name: '某线路',
      sites: [{ key: 'a', name: 'A', type: 3, api: 'csp_A' }],
      lives: [
        {
          name: '央视',
          type: 0,
          url: 'https://example.test/live.m3u',
          ua: 'okhttp/3.12.0',
          epg: 'https://example.test/epg.xml',
          logo: 'https://example.test/logo.png',
        },
        'https://example.test/backup.txt',
      ],
    }),
    { format: 'tvbox' },
  );
  assert.equal(r.rows.length, 1, '站点仍只展开为源，不混入直播');
  assert.ok(r.lives, 'lives 必须出现在解析结果里');
  assert.equal(r.lives?.length, 2);
  const first = r.lives?.[0];
  assert.equal(first?.name, '央视');
  assert.equal(first?.ua, 'okhttp/3.12.0');
  assert.equal(first?.epg, 'https://example.test/epg.xml');
  assert.equal(first?.logo, 'https://example.test/logo.png');
  assert.equal(first?.group, '某线路', '直播源按配置名/线路名分组');
  assert.equal(r.lives?.[1]?.name, '直播源', '纯字符串写法补默认名');
});

test('lives 的 EPG 字段兼容 epgUrl / epgurl（`#914`）', () => {
  const r = parseImportText(
    JSON.stringify({
      lives: [
        { name: 'A', url: 'https://example.test/a.m3u', epgUrl: 'https://example.test/a.xml' },
        { name: 'B', url: 'https://example.test/b.m3u', epgurl: 'https://example.test/b.xml' },
      ],
    }),
    { format: 'tvbox' },
  );
  assert.equal(r.lives?.[0]?.epg, 'https://example.test/a.xml');
  assert.equal(r.lives?.[1]?.epg, 'https://example.test/b.xml');
});

test('lives-only 配置能识别、能解析（0 条站点 + N 条直播）', () => {
  const r = parseImportText(JSON.stringify({ lives: [{ name: '频道', url: 'https://example.test/live.txt' }] }));
  assert.equal(r.format, 'tvbox');
  assert.equal(r.rows.length, 0);
  assert.equal(r.lives?.length, 1);
});

test('配置没 name 时，分组用导入来源标签兜底（不再显示「未命名配置」）（`#914`）', () => {
  const text = JSON.stringify({
    lives: [{ name: '平台直播', url: 'https://example.test/zb.php' }],
    sites: [{ key: 'a', name: 'A', type: 1, api: 'https://a.test/api.php/provide/vod/' }],
  });
  const withLabel = parseImportText(text, { format: 'tvbox', sourceLabel: '影视仓.com' });
  assert.equal(withLabel.lives?.[0]?.group, '影视仓.com');
  assert.equal(withLabel.rows[0]?.group, '影视仓.com', '站点分组与直播源同一口径');

  const noLabel = parseImportText(text, { format: 'tvbox' });
  assert.equal(noLabel.lives?.[0]?.group, '未命名配置', '没有来源可考时才退回内部默认名');
  assert.equal(noLabel.rows[0]?.group, '未命名配置');
});

test('多仓合并后的 lives 带 warehouse（按线路名分组）', () => {
  const r = parseImportText(
    JSON.stringify({
      name: '多仓合并',
      sites: [],
      lives: [{ name: '频道', url: 'https://example.test/live.txt', warehouse: '甲仓' }],
    }),
    { format: 'tvbox' },
  );
  assert.equal(r.lives?.[0]?.group, '甲仓');
});
