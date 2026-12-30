/**
 * `#1087` 在线 JS 蜘蛛：规则定位 / 导入期注水 / 手动刷新。
 *
 * 锁四件事：
 *  ① 规则地址判定：`ext` 优先（drpy），drpy 引擎本体不当规则，非 http(s) 不碰；
 *  ② 注水失败**不抛错**（一条死链不能拖垮整批导入），且已带 `_ruleText` 的行不重复下载；
 *  ③ 注水落盘是内容寻址（`<sha256>.js`），raw 里只记 hash 不记本机路径；
 *  ④ 刷新能识别「远端内容是否变化」。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  __clearFetchMemo,
  hydrateOnlineJsRows,
  onlineJsRuleSource,
  pruneSpiderCache,
  refreshOnlineJsRule,
  withRuleText,
} from './tvbox-online-js';

test('onlineJsRuleSource：ext 里的 http(s) .js 优先（drpy 规则文件）', () => {
  const r = onlineJsRuleSource({
    type: 3,
    api: 'https://a.test/lib/drpy2.min.js',
    ext: 'https://a.test/js/腾讯.js',
  });
  assert.deepEqual(r, { url: 'https://a.test/js/腾讯.js', field: 'ext' });
});

test('onlineJsRuleSource：drpy 引擎本体不当规则（ext 不是 .js 就老实返回 undefined）', () => {
  const r = onlineJsRuleSource({
    type: 3,
    api: 'https://a.test/lib/drpy2.min.js',
    ext: '{"site":"https://x.test"}',
  });
  assert.equal(r, undefined);
});

test('onlineJsRuleSource：catvod 形态取 api 本体', () => {
  const r = onlineJsRuleSource({ type: 3, api: 'https://a.test/js/cntv_open.js?v=2', ext: '{"site":"x"}' });
  assert.deepEqual(r, { url: 'https://a.test/js/cntv_open.js?v=2', field: 'api' });
});

test('onlineJsRuleSource：type 0/1（已投影 maccms）、类名、相对路径都不碰', () => {
  assert.equal(onlineJsRuleSource({ type: 0, api: 'https://a.test/api.php/provide/vod' }), undefined);
  assert.equal(onlineJsRuleSource({ type: 3, api: 'csp_Bili' }), undefined);
  assert.equal(onlineJsRuleSource({ type: 3, api: './js/a.js' }), undefined);
  assert.equal(onlineJsRuleSource({ type: 3, api: 'clan://TVBox/JS/a.js' }), undefined);
});

test('withRuleText：不改入参，元数据齐全', () => {
  const raw = { api: 'https://a.test/a.js' };
  const out = withRuleText(raw, { url: raw.api, field: 'api', text: 'var rule={title:"x"};' });
  assert.equal('_ruleText' in raw, false);
  assert.equal(out['_ruleText'], 'var rule={title:"x"};');
  assert.equal(out['_ruleUrl'], raw.api);
  assert.equal(out['_ruleField'], 'api');
  assert.equal(String(out['_ruleSha256']).length, 64);
  assert.equal(out['_ruleBytes'], 21);
});

test('hydrateOnlineJsRows：失败不抛错、已带 _ruleText 跳过、成功落内容寻址缓存', async () => {
  __clearFetchMemo();
  const dir = mkdtempSync(join(tmpdir(), 'spider-'));
  try {
    const rows = [
      { name: '在线', kind: 'tvbox', raw: { type: 3, api: 'https://a.test/x.js', ext: '{}' } },
      { name: '本地已注入', kind: 'tvbox', raw: { type: 3, api: 'https://a.test/y.js', _ruleText: 'var rule={};' } },
      { name: '死链', kind: 'tvbox', raw: { type: 3, api: 'https://a.test/dead.js' } },
      { name: '非 tvbox', kind: 'maccms', raw: { apiUrl: 'https://a.test/api.php' } },
    ];
    const calls: string[] = [];
    const r = await hydrateOnlineJsRows(rows, {
      dir,
      fetchText: async (url) => {
        calls.push(url);
        if (url.includes('dead')) return { ok: false, error: 'HTTP 404（地址已失效）' };
        return { ok: true, text: 'var rule={title:"在线"};' };
      },
    });

    assert.equal(r.fetched, 1);
    assert.equal(r.skipped, 1);
    assert.deepEqual(r.failed.map((f) => f.name), ['死链']);
    assert.deepEqual(calls.sort(), ['https://a.test/dead.js', 'https://a.test/x.js']);
    // 非 tvbox 行原样返回（不下载）
    assert.equal(r.rows[3]?.raw, rows[3]?.raw);

    const raw = r.rows[0]?.raw as Record<string, unknown>;
    assert.equal(raw['_ruleText'], 'var rule={title:"在线"};');
    assert.ok(existsSync(join(dir, `${String(raw['_ruleSha256'])}.js`)));
    // 失败行保持原样（不留半套字段）
    assert.equal((r.rows[2]?.raw as Record<string, unknown>)['_ruleText'], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hydrateOnlineJsRows：onlyIndexes 只处理勾选行', async () => {
  __clearFetchMemo();
  const dir = mkdtempSync(join(tmpdir(), 'spider-'));
  try {
    const rows = [
      { name: 'a', kind: 'tvbox', raw: { type: 3, api: 'https://a.test/a.js' } },
      { name: 'b', kind: 'tvbox', raw: { type: 3, api: 'https://a.test/b.js' } },
    ];
    const calls: string[] = [];
    const r = await hydrateOnlineJsRows(rows, {
      dir,
      onlyIndexes: new Set([1]),
      fetchText: async (url) => {
        calls.push(url);
        return { ok: true, text: 'var rule={};' };
      },
    });
    assert.deepEqual(calls, ['https://a.test/b.js']);
    assert.equal(r.fetched, 1);
    assert.equal((r.rows[0]?.raw as Record<string, unknown>)['_ruleText'], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refreshOnlineJsRule：识别远端是否变化，并把新正文写回 raw', async () => {
  __clearFetchMemo();
  const dir = mkdtempSync(join(tmpdir(), 'spider-'));
  try {
    const raw = withRuleText({ type: 3, api: 'https://a.test/a.js' }, {
      url: 'https://a.test/a.js',
      field: 'api',
      text: 'var rule={v:1};',
    });
    const same = await refreshOnlineJsRule(raw, {
      dir,
      fetchText: async () => ({ ok: true, text: 'var rule={v:1};' }),
    });
    assert.ok(same.ok);
    if (same.ok) assert.equal(same.changed, false);

    const changed = await refreshOnlineJsRule(raw, {
      dir,
      fetchText: async () => ({ ok: true, text: 'var rule={v:2};' }),
    });
    assert.ok(changed.ok);
    if (changed.ok) {
      assert.equal(changed.changed, true);
      assert.equal(changed.raw['_ruleText'], 'var rule={v:2};');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refreshOnlineJsRule：不是在线 JS 源时给可读原因', async () => {
  const r = await refreshOnlineJsRule({ type: 3, api: 'csp_Bili' }, { dir: tmpdir() });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /在线/);
});

test('缓存文件已存在时不重复写（内容寻址幂等）', async () => {
  __clearFetchMemo();
  const dir = mkdtempSync(join(tmpdir(), 'spider-'));
  try {
    const text = 'var rule={title:"幂等"};';
    const first = await hydrateOnlineJsRows(
      [{ name: 'a', kind: 'tvbox', raw: { type: 3, api: 'https://a.test/a.js' } }],
      { dir, fetchText: async () => ({ ok: true, text }) },
    );
    const file = join(dir, `${String((first.rows[0]?.raw as Record<string, unknown>)['_ruleSha256'])}.js`);
    // 人为改脏缓存：若重复写就会被覆盖回原文
    writeFileSync(file, 'dirty', 'utf8');
    __clearFetchMemo();
    await hydrateOnlineJsRows(
      [{ name: 'a', kind: 'tvbox', raw: { type: 3, api: 'https://a.test/a.js' } }],
      { dir, fetchText: async () => ({ ok: true, text }) },
    );
    assert.equal(readFileSync(file, 'utf8'), 'dirty');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * `#1018` 在线规则缓存回收。
 *
 * 判据：只删**没有任何源引用**的 sha；引用中（`raw._ruleSha256`）的文件即使很旧也保留。
 */
function aged(dir: string, name: string, days: number): void {
  writeFileSync(join(dir, name), 'var rule={};', 'utf8');
  const t = new Date(Date.now() - days * 24 * 3600_000);
  utimesSync(join(dir, name), t, t);
}

test('`#1018` 回收：未引用且超期的删掉，被引用的即使超期也保留', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spider-'));
  try {
    aged(dir, `${'a'.repeat(64)}.js`, 30); // 未引用 + 30 天 ⇒ 删
    aged(dir, `${'b'.repeat(64)}.js`, 30); // 被引用 + 30 天 ⇒ 留
    aged(dir, `${'c'.repeat(64)}.js`, 1); // 未引用但很新 ⇒ 留（还在 keepDays 内）
    const r = pruneSpiderCache(dir, new Set(['b'.repeat(64)]));
    assert.equal(r.deleted, 1);
    assert.deepEqual(readdirSync(dir).sort(), [`${'b'.repeat(64)}.js`, `${'c'.repeat(64)}.js`].sort());
    assert.equal(r.files, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('`#1018` 回收：超出 maxFiles 时按 mtime 从旧到新删未引用的', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spider-'));
  try {
    for (let i = 0; i < 5; i += 1) aged(dir, `${String(i).repeat(64)}.js`, 0.1 * (5 - i));
    const r = pruneSpiderCache(dir, new Set(['4'.repeat(64)]), { maxFiles: 2, keepDays: 999 });
    assert.equal(r.deleted, 3, '留 1 个被引用 + 1 个最新的未引用');
    assert.deepEqual(readdirSync(dir).sort(), [`${'3'.repeat(64)}.js`, `${'4'.repeat(64)}.js`].sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('`#1018` 回收：目录不存在 ⇒ 返回 0，不抛错', () => {
  const r = pruneSpiderCache(join(tmpdir(), `spider-missing-${Date.now()}`), new Set());
  assert.equal(r.deleted, 0);
  assert.equal(r.files, 0);
});
