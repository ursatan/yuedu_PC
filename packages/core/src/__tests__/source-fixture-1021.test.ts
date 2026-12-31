/**
 * `#1021` P1-1 回归夹具：脱敏规则 + 夹具复放（判据与 CLI `--record` 同源）。
 *
 * 为什么锁这个：夹具要进仓（CI 才能跑），所以**必须脱敏**（979）；同时「脱敏后仍能通过
 * 结构断言」是夹具可用的前提 —— 一旦脱敏把结构改坏，回归锁会立刻红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { deriveExpects, maskExpects, maskFixtureId, maskUrlsIn, MASKED_ID_RE, redactUrl, redactValue } from '../diag/fixture-redact';
import { judge } from '../diag/source-assert';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = join(HERE, 'fixtures', 'source-regression');

test('#1021 redactUrl：留域名与媒体扩展名，丢掉标题 slug', () => {
  assert.equal(redactUrl('https://cdn.test/hls/abc123/index.m3u8?t=1'), 'https://cdn.test/<path.m3u8>');
  assert.equal(redactUrl('https://img.test/2026/12/some-title-cover.jpg'), 'https://img.test/<path.jpg>');
  assert.equal(redactUrl('not a url'), '<str>');
});

test('#1021 redactValue：字符串只留长度、数组截前 3、数字布尔原样', () => {
  const r = redactValue({ n: 20, ok: true, title: '某某标题', items: [1, 2, 3, 4, 5], url: 'https://a.test/x/a.mp4' }) as Record<string, unknown>;
  assert.equal(r['n'], 20);
  assert.equal(r['ok'], true);
  assert.equal(r['title'], '<str:4>');
  assert.deepEqual(r['items'], [1, 2, 3]);
  assert.equal(r['url'], 'https://a.test/<path.mp4>');
});

test('#1021 deriveExpects + judge：脱敏后仍能通过结构断言（列表/详情/正文）', () => {
  const list = redactValue({
    items: [{ title: '标题', url: 'https://site.test/post/abc' }, { title: '二', url: 'https://site.test/post/def' }],
  });
  const listExpects = deriveExpects(list, 'category');
  assert.deepEqual(listExpects, ['items.length>=2', 'items[0].title', 'items[0].url~=https://site.test']);
  assert.equal(judge(list, listExpects).state, 'PASS');

  const detail = redactValue({ detail: { name: '书名' }, chapters: [{ name: '一' }] });
  assert.equal(judge(detail, deriveExpects(detail, 'detail')).state, 'PASS');

  const content = redactValue({ html: '', media: { url: 'https://cdn.test/hls/x/index.m3u8' } });
  const cExpects = deriveExpects(content, 'content');
  assert.ok(cExpects.includes('media.url~=.m3u8'));
  assert.equal(judge(content, cExpects).state, 'PASS');
});

test('#1022 deriveExpects 必须吃**脱敏后**的结果（脱敏会截断数组，断言要跟着截断）', () => {
  // 原始 40 条 → 若用原始条数当断言，落盘的 payload 只有 3 条，复放必红
  const raw = { items: Array.from({ length: 40 }, (_, i) => ({ title: `标题${i}`, url: 'https://site.test/p/x' })) };
  const red = redactValue(raw);
  assert.equal(deriveExpects(raw, 'category')[0], 'items.length>=40');
  assert.equal(deriveExpects(red, 'category')[0], 'items.length>=3');
  assert.equal(judge(red, deriveExpects(red, 'category')).state, 'PASS', '断言与夹具同源才可复放');
});

test('#1039 maskFixtureId：稳定 8 位 hash（同 id 同值、不同 id 不同值）', () => {
  const a = maskFixtureId('https___www.example.com');
  assert.match(a, MASKED_ID_RE);
  assert.equal(a, maskFixtureId('https___www.example.com'));
  assert.notEqual(a, maskFixtureId('https___www.h60ce4e.test'));
});

test('#1039 maskUrlsIn：只换 host，scheme/端口/路径/查询串/后缀全留', () => {
  const id = maskFixtureId('https___www.example.com');
  const masked = maskUrlsIn(
    { u: 'https://real.site:8443/hls/abc/index.m3u8?t=1', s: '<str:4>', n: 3, list: ['http://a.b/x.jpg'] },
    id,
  ) as Record<string, unknown>;
  assert.equal(masked['u'], `https://${id}.test:8443/hls/abc/index.m3u8?t=1`);
  assert.equal(masked['s'], '<str:4>');
  assert.equal(masked['n'], 3);
  assert.deepEqual(masked['list'], [`http://${id}.test/x.jpg`]);
});

test('#1039 maskExpects：断言里手写的域名一起换，且换完仍能判过', () => {
  const id = maskFixtureId('https___real.site');
  const payload = maskUrlsIn(redactValue({ items: [{ title: '标题', url: 'https://real.site/p/abc' }] }), id);
  const expects = maskExpects(['items.length>=1', 'items[0].url~=https://real.site'], id);
  assert.deepEqual(expects, ['items.length>=1', `items[0].url~=https://${id}.test`]);
  assert.equal(judge(payload, expects).state, 'PASS');
  assert.equal(JSON.stringify({ payload, expects }).includes('real.site'), false, 'mask 后不得残留真实域名');
});

test('#1021 夹具目录复放：每个 *.json 都必须 PASS（目录不存在则跳过）', () => {
  if (!existsSync(FIXTURE_ROOT)) return;
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.json')) files.push(p);
    }
  };
  walk(FIXTURE_ROOT);
  for (const f of files) {
    const rec = JSON.parse(readFileSync(f, 'utf8')) as { id?: string; expects?: string[]; payload?: unknown };
    const v = judge(rec.payload, rec.expects ?? []);
    assert.equal(v.state, 'PASS', `${f} 复放失败：${v.results.filter((r) => !r.ok).map((r) => `${r.spec.path}${r.spec.op}${r.spec.want}`).join(', ')}`);
    // `#1039` 已用假名的夹具：payload 里不允许再出现别的 host（防「录了一半」把真实域名带进仓）
    if (typeof rec.id === 'string' && MASKED_ID_RE.test(rec.id)) {
      const hosts = new Set([...JSON.stringify(rec.payload).matchAll(/https?:\/\/([^\s/?#"\\]+)/g)].map((m) => (m[1] ?? '').replace(/:\d+$/, '')));
      for (const h of hosts) assert.equal(h, `${rec.id}.test`, `${f} 残留真实 host：${h}`);
    }
  }
});
