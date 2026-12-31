/**
 * **R104（D-16）源列表轻量投影** —— `GET /api/sources/summary` 的回归锁。
 *
 * 背景（实测，1059 源的真实库）：
 *  · `GET /api/sources` = **1,645,291 B**（gzip 524,333），其中 `loginUrl` 一项 **893,732 B（54%）**、
 *    `comment` 167,771 B —— 这两项只有源管理页 / 登录对话框要用；
 *  · 首页外壳（「N 源」徽标）与首页统计此前在 `mount` 时就拉整份全量 ⇒ 每次打开应用白传 1.6 MB。
 *
 * 本文件锁四件事（都是「改坏了不会报错、只会悄悄退化」的那类）：
 *  ① 投影**只**含白名单字段（不许把 `loginUrl` / `comment` / 登录形态混回来）；
 *  ② 老接口 `GET /api/sources` **仍然**带 `loginUrl` 与 `comment`（加法，不是替换）；
 *  ③ 过滤参数（`kind`）与 `total` 口径与老接口一致；
 *  ④ `err` 标记只由「备注含 `//error`」触发，不误报。
 *
 * R124（F-18）追加⑤⑥：投影补齐发现页/搜索池的 6 个字段（`url`/`icon`/`sourceType`/`health`/
 * `hasContentRule`/`hasStartPage`），且**与全量逐值一致** —— 换接口不许改变「哪些源能被发现/搜索」。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { AppHandle } from '../app';

let handle: AppHandle;
let dataDir = '';

/**
 * 投影允许出现的键（多一个就是「白背字节」）。
 *
 * R124（F-18）：补了发现页 / 搜索候选池真正要用的 6 个字段
 * （`url` / `icon` / `sourceType` / `health` / `hasContentRule` / `hasStartPage`），
 * 那两处从此只读投影。再加字段前先回答一句「谁在用、能不能按 id 现查」。
 */
const SUMMARY_KEYS = new Set([
  'id', 'kind', 'name', 'state', 'addedAt', 'group', 'customOrder',
  'hasSearch', 'hasExplore', 'webViewOnly', 'hasContentRule', 'hasStartPage',
  'url', 'icon', 'sourceType', 'health', 'err',
]);
/** 明确不许出现在投影里的重字段（写出来是为了让回归信息更直白） */
const FORBIDDEN = [
  'loginUrl', 'comment', 'loginKind', 'loginNeedBrowser', 'hasLoginInfo',
  'pinned', 'respondTime', 'lastUpdateTime', 'raw',
];

async function get(url: string): Promise<{ code: number; body: unknown; raw: string }> {
  const r = await handle.app.inject({ method: 'GET', url });
  return { code: r.statusCode, body: r.json(), raw: r.body };
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-src-summary-'));
  // ★ 必须在 createApp() 之前就位（路径常量是装配时读 env 算出来的）
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  const { createApp } = await import('../app');
  handle = createApp();
  await handle.app.ready();

  // 造两条源：一条带「能压出体积」的重字段 + //error 标记，一条干净的对照
  const heavy = {
    bookSourceName: 'R104 重字段源',
    bookSourceUrl: 'https://r104.example.com',
    bookSourceGroup: '测试组',
    bookSourceComment: '//error 故意标异常',
    bookSourceType: 0,
    loginUrl: 'data:text/html;base64,' + 'A'.repeat(4096),
    searchUrl: '/search?q={{key}}',
    ruleSearch: { bookList: '.item', name: '.name' },
  };
  const clean = {
    bookSourceName: 'R104 干净源',
    bookSourceUrl: 'https://r104b.example.com',
    bookSourceGroup: '测试组',
    bookSourceType: 0,
  };
  for (const body of [heavy, clean]) {
    const r = await handle.app.inject({ method: 'POST', url: '/api/sources', payload: body });
    assert.equal(r.statusCode, 200, `造源失败：${r.body}`);
  }
});

after(async () => {
  try {
    await handle?.app.close();
  } finally {
    handle?.dispose();
    /**
     * Windows：`dispose()` 里的 `void userStoreRef.close()` 是 fire-and-forget，
     * sqlite 句柄在本进程内不会释放 ⇒ 立刻 `rmSync` 必 EBUSY（`app-smoke` 里已记录同一现象）。
     * 删不掉就留着 —— 一次性目录由系统清理，不能让收尾把整包判红。
     */
    if (dataDir) {
      try {
        fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
      } catch {
        /* EBUSY：留给系统清 */
      }
    }
  }
});

test('R104 ① 投影只含白名单字段（重字段一个都不带）', async () => {
  const r = await get('/api/sources/summary');
  assert.equal(r.code, 200);
  const body = r.body as { total: number; sources: Array<Record<string, unknown>> };
  assert.ok(Array.isArray(body.sources) && body.sources.length >= 2, '至少包含刚造的两条源');
  for (const s of body.sources) {
    for (const k of Object.keys(s)) {
      assert.ok(SUMMARY_KEYS.has(k), `投影里多出了字段 ${k}（不在白名单里 ⇒ 白背字节）`);
    }
    for (const k of FORBIDDEN) {
      assert.equal(s[k], undefined, `投影里不该有 ${k}`);
    }
    // 必需字段仍在（前端把它当 SourceInfo 用的前提）
    assert.equal(typeof s.id, 'string');
    assert.equal(typeof s.kind, 'string');
    assert.equal(typeof (s.state as { enabled?: boolean }).enabled, 'boolean');
    assert.equal(typeof s.addedAt, 'number');
  }
});

test('R104 ② 老接口 `GET /api/sources` 一个字段都没少（加法不是替换）', async () => {
  const r = await get('/api/sources');
  assert.equal(r.code, 200);
  const body = r.body as { sources: Array<Record<string, unknown>>; removed: unknown[]; trash: unknown[] };
  assert.ok(Array.isArray(body.removed) && Array.isArray(body.trash), '老接口的 removed / trash 必须还在');
  const heavy = body.sources.find((s) => s.name === 'R104 重字段源');
  assert.ok(heavy, '老接口里必须能找到刚造的源');
  // R123：本测试的源是本进程刚 import 的（raw 完整）⇒ loginUrl 仍在；重启后启动装载的 lite 源
  // 这里会变 undefined（原始值在 `GET /api/sources/:id`）—— 这是 F-19 的预期收口，见 R123 回执。
  assert.equal(typeof heavy.loginUrl, 'string', '完整 raw 的源在老接口里必须带 loginUrl');
  assert.match(String(heavy.comment ?? ''), /\/\/error/, 'comment 必须仍由老接口提供（源管理页要用）');
  // 对照：同一份数据在投影里没有这些
  const sum = (await get('/api/sources/summary')).body as { sources: Array<Record<string, unknown>> };
  const sumHeavy = sum.sources.find((s) => s.name === 'R104 重字段源');
  assert.ok(sumHeavy, '投影里也要有这条源');
  assert.equal(sumHeavy.loginUrl, undefined);
  assert.equal(sumHeavy.comment, undefined);
});

test('R104 ③ `kind` 过滤与 `total` 口径与老接口一致', async () => {
  const all = (await get('/api/sources/summary')).body as { total: number; sources: unknown[] };
  assert.equal(all.total, all.sources.length, 'total 必须等于本次返回条数');
  const legado = (await get('/api/sources/summary?kind=legado')).body as { total: number; sources: Array<Record<string, unknown>> };
  assert.ok(legado.sources.length >= 2, '按 kind=legado 能筛到刚造的两条');
  assert.ok(legado.sources.every((s) => s.kind === 'legado'), '过滤后不许混入别的引擎');
  const legacy = (await get('/api/sources?kind=legado')).body as { total: number; sources: unknown[] };
  assert.equal(legado.total, legacy.total, '两边 total 必须一致（同一份 listSources）');
});

test('R104 ④ `err` 只由备注里的 `//error` 触发', async () => {
  const body = (await get('/api/sources/summary?kind=legado')).body as { sources: Array<Record<string, unknown>> };
  const bad = body.sources.find((s) => s.name === 'R104 重字段源');
  const ok = body.sources.find((s) => s.name === 'R104 干净源');
  assert.equal(bad?.err, true, '备注含 //error ⇒ err: true');
  assert.equal(ok?.err, undefined, '干净源不该带 err（只会白背字节）');
});

test('R104 ⑤ 空库也成立（只剩内置 demo 源；total 与 sources 对齐）', async () => {
  // 用 kind=demo 模拟「没有用户源」这一侧：投影与老接口的条数仍必须一致
  const sum = (await get('/api/sources/summary?kind=demo')).body as { total: number; sources: unknown[] };
  const legacy = (await get('/api/sources?kind=demo')).body as { total: number; sources: unknown[] };
  assert.equal(sum.total, sum.sources.length);
  assert.equal(sum.total, legacy.total, '同一过滤下两边条数必须相等');
});

/**
 * R124（F-18）：发现页与搜索候选池改成只读投影后，**判据依赖的字段必须逐值一致**。
 *
 * 这条是 R124 的核心验收线：换个接口不许改变「哪些源能出现在发现页 / 搜索池」。
 * 做法不是抽查两个字段，而是把两边都拿回来、对**探针字段集合**逐条比对 ——
 * 少一个字段（或多一个字段但判据不同）就是发现页悄悄少一片源，而界面上不会有任何报错。
 */
test('R124 ⑥ 投影与全量：判据字段逐值一致（换接口不许改变筛选结果）', async () => {
  const sum = (await get('/api/sources/summary')).body as { sources: Array<Record<string, unknown>> };
  const full = (await get('/api/sources')).body as { sources: Array<Record<string, unknown>> };
  const byId = new Map(full.sources.map((s) => [String(s.id), s]));
  /** 发现页 / 搜索池真正会读的字段（`gate` + 类型/分组筛选 + 质量分/健康态 + 打开方式） */
  const PROBE = [
    'kind', 'name', 'group', 'customOrder', 'sourceType', 'url', 'icon',
    'hasExplore', 'hasSearch', 'webViewOnly', 'hasContentRule', 'hasStartPage',
  ] as const;
  let compared = 0;
  for (const s of sum.sources) {
    const f = byId.get(String(s.id));
    assert.ok(f, `全量里找不到投影里的源 ${s.id}`);
    for (const k of PROBE) {
      assert.deepEqual(s[k], f![k], `字段 ${k} 在投影与全量之间不一致（源 ${s.name ?? s.id}）`);
    }
    assert.deepEqual(s.state, f!.state, 'state 必须逐值一致（能力门与用户开关都读它）');
    // `health`：两边都必须是同一个存储给的（未体检 ⇒ 都没有）
    assert.deepEqual(s.health, f!.health, 'health 必须与全量同源（搜索池按它剔 dead 源）');
    compared += 1;
  }
  assert.ok(compared >= 3, `至少要覆盖 3 条源（含内置 demo），实测 ${compared}`);
});
