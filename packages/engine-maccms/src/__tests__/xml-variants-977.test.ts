/**
 * CMS XML 分支差异（用户 2026-12-06「强化 CMS 引擎对 XML 的支持」）：
 *  · `<video id="…">` 带属性也要能被识别（旧正则只认裸 `<video>`）；
 *  · 分类表可能写成 `<ty id="1">`；
 *  · `<last>/<score>/<hits>/<len>` 这类扩展字段要映射到标准 vod_ 字段。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmsXmlToJson } from '../xml';

const XML = `<?xml version="1.0" encoding="utf-8"?>
<rss version="5.1">
  <class><ty id="23">伦理片</ty><ty id="24">动作片</ty></class>
  <list page="1" pagecount="3" recordcount="2" pagesize="20">
    <video id="250796">
      <id>250796</id><tid>23</tid>
      <name><![CDATA[义姐不良]]></name>
      <note><![CDATA[HD]]></note>
      <last>2026-01-13 13:44:39</last>
      <score>8.6</score>
      <len>01:58:00</len>
      <pic>https://img/x.jpg</pic>
      <dl><dd flag="m3u8"><![CDATA[正片$https://v.x/a/index.m3u8]]></dd></dl>
    </video>
  </list>
</rss>`;

test('cmsXmlToJson：带属性的 <video> 也能解析（不能只认裸标签）', () => {
  const j = cmsXmlToJson(XML);
  assert.equal(j.list?.length, 1, '应解析出 1 条');
  const v = j.list![0]!;
  assert.equal(v.vod_name, '义姐不良');
  assert.equal(v.vod_tid, '23');
  assert.equal(v.type_name, '伦理片', '<ty> 分类表要生效');
});

test('cmsXmlToJson：扩展字段映射（last/score/len）', () => {
  const v = cmsXmlToJson(XML).list![0]!;
  assert.equal(v.vod_pubdate, '2026-01-13 13:44:39');
  assert.equal(v.vod_score, '8.6');
  assert.equal(v.vod_duration, '01:58:00');
  assert.equal(v.vod_remarks, 'HD');
  assert.ok(String(v.vod_play_url).includes('index.m3u8'));
});

test('cmsXmlToJson：分页属性照旧', () => {
  const j = cmsXmlToJson(XML);
  assert.equal(j.page, 1);
  assert.equal(j.pagecount, 3);
  assert.equal(j.total, 2);
  assert.equal(j.limit, 20);
});
