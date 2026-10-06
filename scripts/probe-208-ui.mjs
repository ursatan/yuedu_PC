/**
 * `#208` ⑤ **UI 集成**验收探针（用户 2026-10-06「下一步⑤ UI 集成」）。
 *
 * ## 交付面（三块）
 *  a. 设置页 → 数据备份：**WebDAV 区块**（此前是「规划中」占位）；
 *  b. 设置页 → 源分享（新分区）：**直链上传规则**（决定分享时传到哪个网盘）；
 *  c. 源管理：工具栏「🔗 口令导入」+ 行内 ⋯「📤 分享口令…」。
 *
 * ## 断言清单
 * 【A 设置页 WebDAV】
 *   A1 `[data-wd-block]` 在、「规划中」标签**消失**（占位 → 真实现）
 *   A2 未配置 ⇒ 同步/只拉/删除三键 `disabled`（而测试/保存可点）
 *   A3 填 url+账号+密码 → 保存 ⇒ 服务端 `configured=true`
 *   A4 ★ **密码不回显**：`config.password === ''` 且 `hasPassword === true`
 *   A5 ★ **空密码再保存不会冲掉旧密码**（服务端 `PUT /api/webdav` 的保护）——
 *      这是「用户只改了个开关就把密码弄丢」那类事故的护栏
 *   A6 测试连接（本地 mock 回 207）⇒ 界面显示「连接成功」
 *   A7 同步一次 ⇒ 出现同步报告（5 个统计格）
 *   A8 备份 → 列出 → **恢复**：★ 恢复用的 zip 就是上一步真上传上去的那一份
 *      （mock 把 PUT 的字节原样吐回）⇒ 「备份假成功」在 A8 必然暴露
 * 【B 源分享规则】
 *   B1 生效规则显示「内置默认」；内置 3 条 chips 在
 *   B2 粘贴 mock 规则 → 保存 ⇒ `GET /api/share/direct-link` 的 `custom=true` 且 uploadUrl 指向 mock
 *   B3 「测试上传」⇒ 界面显示下载地址，且 mock 真的收到了一次 POST（防空转计数）
 * 【C 分享口令（源 → 口令，端到端）】
 *   C1 工具栏「🔗 口令导入」在；⋯ 菜单里有「📤 分享口令…」
 *   C2 点开分享 ⇒ 出 `[data-share-ok]`，口令以「复制口令到阅读导入」开头
 *   C3 ★ 下载地址 = mock 地址（源 json 真上传 + 规则真求值）
 *   C4 ★ mock 收到的上传报文里**有内容**（>100 字节）且文件名不是 `test.json`
 * 【D 口令导入（口令 → 源，闭环）】
 *   D1 把 C2 那条**真口令**粘进口令导入框 ⇒ 识别为「书源」且地址 = mock 地址
 *      ★★ 这是 encode → decode 的端到端往返证明（不是两边各自测）
 *   D2 抓取并预览 ⇒ 新增 1 条；导入 ⇒ 服务端源数 +1 且新源名正确
 * 【E 解码分类（对偶断言）】
 *   E1 把真口令的 `！sy©` 改成 `！jh©`（**只改这一处**）⇒ 提示「只能导入书源口令」
 *      ★ 对偶：同一段文本其余照抄 ⇒ 证明这条分支来自**类型判定**，不是「恰好解析失败」
 *   E2 把过期戳换成昨天的 7 位 ⇒ 提示「已过期」
 *   E3 纯垃圾文本 ⇒ 提示「不是一段分享口令」
 *
 * ## 纪律
 * - 临时实例（换端口 + 独立 `YUEDU_DATA_DIR` + 独立 `YUEDU_WEBDAV_FILE`/`YUEDU_SHARE_DL_FILE`），**不碰 3000**；
 * - 数据目录走系统临时目录（仓库 `tmp/` 下建 SQLite 会卡死 `migrate()`）；
 * - 页面片段全部外置在 `pages/probe-208-ui.mjs`（`D8`=B）。
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pageSrc } from './_page.mjs';
import * as PG from './pages/probe-208-ui.mjs';
import { probeTmp } from './_probe-env.mjs';

const PORT = Number(process.env.SMOKE_PORT ?? 3542);
const APP = 'http://127.0.0.1:' + PORT;
const CDP = Number(process.env.SMOKE_CDP ?? 9456);
/** 本地「假网盘 + 假 WebDAV」的端口（同一个 mock 服务两种角色，省一个进程） */
const MPORT = Number(process.env.SMOKE_MOCK ?? 3987);
const MOCK = 'http://127.0.0.1:' + MPORT;
const REPO = path.resolve('.');
const TMP = probeTmp('probe-208');

let pass = 0, fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  OK   ' + msg); }
  else { fail += 1; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 15000, step = 250) {
  const t0 = Date.now();
  for (;;) {
    let v = null;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}

let ws, msgId = 0, SID;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evalJs(expr, sessionId = SID) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error('页面异常：' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}
async function nav(hash, ms = 2500) {
  await evalJs('location.hash = ' + JSON.stringify(hash) + '; true');
  await sleep(ms);
}
/** 真实 CDP 鼠标点击（浮层/菜单一律用它：合成 click 会绕过命中测试与冒泡语义） */
async function clickAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y) }, SID);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, SID);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }, SID);
  await sleep(350);
}
function findChromium() {
  const env = process.env.YUEDU_CHROMIUM_PATH;
  if (env) return env;
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  for (const base of [path.join(home, 'AppData/Local/ms-playwright'), path.join(home, '.cache/ms-playwright')]) {
    if (!fs.existsSync(base)) continue;
    for (const d of fs.readdirSync(base).filter((x) => x.includes('headless')).sort().reverse()) {
      for (const sub of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-headless-shell-win64/chrome.exe']) {
        const p = path.join(base, d, sub);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return '';
}

/* ─────────────────── mock：假网盘 + 假 WebDAV ─────────────────── */

/** mock 服务端记录（供「防空转」断言用：证明请求真的到过） */
const mockLog = { uploadPosts: 0, lastUploadBytes: 0, lastUploadName: '', propfind: 0, puts: 0, gets: 0 };
/** 路径 → 字节（PUT 存、GET 取）—— 恢复用的 zip 就是「备份」那一步真上传上来的那一份 */
const store = new Map();

/** 假 WebDAV 的 PROPFIND 响应（`parsePropFind` 用 DOMParser 读 `DAV:response`） */
function propfindXml(reqUrl, withZips) {
  const self =
    '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' +
    '<d:response><d:href>' + reqUrl + '</d:href><d:propstat><d:prop>' +
    '<d:resourcetype><d:collection/></d:resourcetype>' +
    '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
  if (!withZips) return self + '</d:multistatus>';
  let s = self;
  for (const [p, v] of store) {
    const name = p.split('/').pop();
    s +=
      '<d:response><d:href>' + p + '</d:href><d:propstat><d:prop>' +
      '<d:displayname>' + name + '</d:displayname>' +
      '<d:getcontentlength>' + v.length + '</d:getcontentlength>' +
      '<d:getlastmodified>Mon, 06 Oct 2026 01:00:00 GMT</d:getlastmodified>' +
      '<d:resourcetype/>' +
      '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>';
  }
  return s + '</d:multistatus>';
}

/** 被导入的「书源」内容（口令导入那一端会抓它） */
const SHARED_SOURCE = JSON.stringify({
  bookSourceName: '口令源乙',
  bookSourceUrl: 'https://pass-b.local/',
  bookSourceGroup: '探针',
  ruleBookInfo: { name: 'h1', tocUrl: 'a' },
});

function startMock() {
  const srv = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = req.url || '/';
      const body = Buffer.concat(chunks);
      const p = url.split('?')[0];
      if (req.method === 'PROPFIND') {
        mockLog.propfind += 1;
        // 进度目录只回自己（否则备份 zip 会被当成进度文件去解析）
        const withZips = !/bookProgress/i.test(p);
        res.writeHead(207, { 'content-type': 'application/xml; charset=utf-8' });
        res.end(propfindXml(url, withZips));
        return;
      }
      if (req.method === 'PUT') {
        mockLog.puts += 1;
        store.set(p, body);
        res.writeHead(201); res.end(); return;
      }
      if (req.method === 'POST') {
        mockLog.uploadPosts += 1;
        mockLog.lastUploadBytes = body.length;
        const m = /filename="([^"]*)"/.exec(body.toString('latin1'));
        mockLog.lastUploadName = m ? m[1] : '';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: MOCK + '/dl/ok.json' }));
        return;
      }
      if (req.method === 'GET') {
        mockLog.gets += 1;
        if (store.has(p)) {
          res.writeHead(200, { 'content-type': 'application/zip' });
          res.end(store.get(p)); return;
        }
        if (p.startsWith('/dl/')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(SHARED_SOURCE); return;
        }
        res.writeHead(404); res.end(); return;
      }
      res.writeHead(200); res.end('{}');
    });
  });
  return new Promise((r) => srv.listen(MPORT, '127.0.0.1', () => r(srv)));
}

/* ─────────────────────────── 主流程 ─────────────────────────── */

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');

  const mockSrv = await startMock();

  const log = fs.openSync(path.join(TMP, 'server.txt'), 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'),
      YUEDU_CMS_DIR: path.join(REPO, 'apps/server/sources/cms'),
      YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
      // ★ 这两个必须指到临时目录：否则探针会改掉用户那份真实配置
      YUEDU_WEBDAV_FILE: path.join(TMP, 'webdav.json'),
      YUEDU_SHARE_DL_FILE: path.join(TMP, 'direct-link-upload.json'),
    },
    stdio: ['ignore', log, log],
  });
  const chrome = spawn(findChromium(), [
    '--remote-debugging-port=' + CDP, '--headless=old', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + path.join(TMP, 'chrome-profile'),
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-1200));
    check(true, '临时实例已启动（端口 ' + PORT + '，不碰 3000；mock 在 ' + MPORT + '）');

    let wsUrl = '';
    for (let i = 0; i < 80; i += 1) {
      try { wsUrl = (await (await fetch('http://127.0.0.1:' + CDP + '/json/version', { signal: AbortSignal.timeout(800) })).json()).webSocketDebuggerUrl; if (wsUrl) break; } catch {}
      await sleep(300);
    }
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const pp = pending.get(m.id); pending.delete(m.id);
        if (m.error) pp.reject(new Error(m.error.message)); else pp.resolve(m.result);
      }
    });
    const { targetInfos } = await send('Target.getTargets');
    const attached = await send('Target.attachToTarget', {
      targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true,
    });
    SID = attached.sessionId;
    await send('Page.enable', {}, SID);
    await send('Runtime.enable', {}, SID);
    await send('Page.navigate', { url: APP + '/#/' }, SID);
    for (let i = 0; i < 60; i += 1) { if (await evalJs('!!window.__pinia', SID)) break; await sleep(400); }
    if (!(await evalJs('!!window.__pinia', SID))) throw new Error('应用没挂载');
    await sleep(1200);

    // 造一个待分享的源（服务端返回的 id 是规范化 bookSourceUrl，别自己拼）
    const impRes = await (await fetch(APP + '/api/sources/import', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: JSON.stringify({
          bookSourceName: '分享源甲', bookSourceUrl: 'https://share-a.local/',
          bookSourceGroup: '探针', ruleBookInfo: { name: 'h1', tocUrl: 'a' },
        }),
        format: 'auto',
      }),
    })).json();
    const srcBefore = ((await (await fetch(APP + '/api/sources')).json()).sources ?? []);
    /**
     * ⚠️ 不写死「现有源数」：临时实例还会加载 `apps/server/sources/cms` 那批源，
     * 所以只能用**相对计数**（导入前后 +1）与**名字**来断言。
     */
    check(impRes.inserted === 1, '前置：导入 1 个待分享源（实例现有 ' + srcBefore.length + ' 条源）');
    await nav('#/source-mgr', 2500);
    // ★ 强制重取前端 store —— 否则界面里没有这条新源（见 fragRefreshSources 的注释）。
    //   放在导航**之后**：`sources` store 要等 SourceManagerView 挂载才被实例化，
    //   否则 `pinia._s.get('sources')` 是 undefined（`_s` 是 Map，没人引用过就没有）。
    const uiCount = await evalJs(pageSrc(PG.fragRefreshSources));
    check(uiCount === srcBefore.length, '前端 store 已刷新到 ' + uiCount + ' 条（与服务端一致）');
    await sleep(800);

    /* ================= A. 设置页 WebDAV ================= */
    console.log('\n【A 设置页 WebDAV 区块（#208 ⑤）】');
    await nav('#/settings', 2500);
    const a0 = await evalJs(pageSrc(PG.fragOpenSection, '数据备份'));
    check(a0 === 'ok', '切到「数据备份」分区（' + a0 + '）');
    await sleep(900);
    let a = await evalJs(pageSrc(PG.fragWdState));
    check(!!a && a.hasBlock === true, '★ WebDAV 区块在（`[data-wd-block]`）');
    check(!!a && a.plannedTag === false, '★ 「规划中」占位标签已消失（占位 → 真实现）');
    check(!!a && a.syncDisabled === true && a.pullDisabled === true && a.delDisabled === true,
      '★ 未配置 ⇒ 同步/只拉取/删除 三键禁用（' +
        JSON.stringify([a && a.syncDisabled, a && a.pullDisabled, a && a.delDisabled]) + '）');
    check(!!a && a.testDisabled === false && a.saveDisabled === false,
      '防空转：测试/保存**没**被一起禁掉（否则上面的禁用可能只是整块没渲染）');

    // A3 填表 + 保存
    const fill = await evalJs(pageSrc(PG.fragFillWd, { url: MOCK + '/dav', username: 'probe', password: 'secret1', dir: '' }));
    check(!!fill && fill.url && fill.user && fill.pass, '填入地址/账号/密码（' + JSON.stringify(fill) + '）');
    await evalJs(pageSrc(PG.fragClick, '[data-wd-save]'));
    await sleep(1200);
    a = await evalJs(pageSrc(PG.fragWdState));
    check(/已保存/.test(a && a.msg), '保存后界面提示（' + JSON.stringify(a && a.msg) + '）');
    const wd1 = await (await fetch(APP + '/api/webdav')).json();
    check(wd1.configured === true, '★ 服务端 `configured=true`（配置真落盘）');
    check(wd1.config.password === '' && wd1.config.hasPassword === true,
      '★ 密码**不回显**（password=' + JSON.stringify(wd1.config.password) + '，hasPassword=' + wd1.config.hasPassword + '）');
    check(/留空/.test(a && a.passPlaceholder), '密码框占位说明了「留空 = 不修改」（' + JSON.stringify(a && a.passPlaceholder) + '）');

    // A5 空密码再保存 —— 不能把旧密码冲掉
    await evalJs(pageSrc(PG.fragFillWd, { url: MOCK + '/dav', username: 'probe', password: '', dir: '' }));
    await evalJs(pageSrc(PG.fragClick, '[data-wd-save]'));
    await sleep(1200);
    const wd2 = await (await fetch(APP + '/api/webdav')).json();
    check(wd2.configured === true && wd2.config.hasPassword === true,
      '★ 密码框留空再保存 ⇒ 旧密码**没被冲掉**（hasPassword=' + wd2.config.hasPassword + '）');

    // A6 测试连接
    await evalJs(pageSrc(PG.fragClick, '[data-wd-test]'));
    await sleep(1500);
    a = await evalJs(pageSrc(PG.fragWdState));
    check(/连接成功/.test(a && a.msg) && /ok/.test(a && a.msgClass),
      '★ 测试连接成功（mock 回 207）—— 界面 ' + JSON.stringify(a && a.msg));
    check(mockLog.propfind > 0, '防空转：mock 真的收到了 PROPFIND（' + mockLog.propfind + ' 次）');

    a = await evalJs(pageSrc(PG.fragWdState));
    check(a.syncDisabled === false, '★ 配置好之后「同步一次」变为可点');

    // A7 同步一次
    await evalJs(pageSrc(PG.fragClick, '[data-wd-sync]'));
    await sleep(3000);
    a = await evalJs(pageSrc(PG.fragWdState));
    check(/同步完成/.test(a && a.msg), '同步一次跑通（' + JSON.stringify(a && a.msg) + '）');
    check(!!a && a.reportStats.length === 5,
      '★ 同步报告出现且是 5 个统计格（' + JSON.stringify(a && a.reportStats) + '）');

    // A8 备份 → 列出 → 恢复
    await evalJs(pageSrc(PG.fragClick, '[data-wd-backup-do]'));
    await sleep(4000);
    a = await evalJs(pageSrc(PG.fragWdState));
    check(/已备份/.test(a && a.msg), '★ 备份到云端（' + JSON.stringify(a && a.msg) + '）');
    check(mockLog.puts > 0 && [...store.values()].some((v) => v.length > 200),
      '防空转：mock 真的收到了 PUT 且字节数 ' + JSON.stringify([...store.values()].map((v) => v.length)));

    const bk = await evalJs(pageSrc(PG.fragBkList));
    check(Array.isArray(bk) && bk.length === 1 && /^backup.*\.zip$/.test(bk[0].name) && /恢复/.test(bk[0].btn),
      '★ 云端备份列出 1 项且带「恢复…」按钮（' + JSON.stringify(bk) + '）');

    // 恢复：confirm 接受（用页面原生的 confirm 桩，避免真弹窗卡住）
    await evalJs('window.__confirmOk = true; window.confirm = function () { return window.__confirmOk; }; true');
    await evalJs(pageSrc(PG.fragClick, '[data-wd-backup-list-body] .bk-item button'));
    await sleep(4000);
    a = await evalJs(pageSrc(PG.fragWdState));
    check(/已从/.test(a && a.msg),
      '★★ 恢复成功且用的是**刚上传的那份 zip**（' + JSON.stringify(a && a.msg) + '）—— 若「备份」是假成功，这里必然失败');

    /* ================= B. 源分享规则 ================= */
    console.log('\n【B 直链上传规则（源分享）】');
    const b0 = await evalJs(pageSrc(PG.fragOpenSection, '源分享'));
    check(b0 === 'ok', '切到「源分享」分区（' + b0 + '）');
    await sleep(1000);
    let b = await evalJs(pageSrc(PG.fragDlState));
    check(!!b && b.hasCur === true, '★ 显示当前生效规则');
    check(/内置默认/.test(b && b.curText), '初始标为「内置默认」（' + JSON.stringify((b && b.curText || '').slice(0, 80)) + '）');
    check(!!b && b.chips.length === 3, '内置 3 条规则 chip（' + JSON.stringify(b && b.chips) + '）');

    const dlRule = {
      uploadUrl: MOCK + '/up,{"method":"POST","body":{"file":"fileRequest"},"type":"multipart/form-data"}',
      downloadUrlRule: "$.data@js:'" + MOCK + "/dl/ok.json'",
      summary: '探针本地网盘',
      compress: false,
      expiryDate: 30,
    };
    await evalJs(pageSrc(PG.fragSetTextarea, '[data-dl-paste]', JSON.stringify(dlRule, null, 2)));
    await sleep(200);
    await evalJs(pageSrc(PG.fragClick, '[data-dl-save]'));
    await sleep(1500);
    b = await evalJs(pageSrc(PG.fragDlState));
    check(/已保存为自定义规则/.test(b && b.msg), '保存自定义规则（' + JSON.stringify(b && b.msg) + '）');
    const dlState = await (await fetch(APP + '/api/share/direct-link')).json();
    check(dlState.custom === true && dlState.rule.uploadUrl.includes(':' + MPORT + '/up'),
      '★ 服务端 `custom=true` 且 uploadUrl 指向 mock（' + JSON.stringify(dlState.rule.uploadUrl).slice(0, 90) + '）');
    b = await evalJs(pageSrc(PG.fragDlState));
    check(b.resetDisabled === false, '「恢复内置默认」此时可点（custom=true ⇒ 有东西可恢复）');

    const upBefore = mockLog.uploadPosts;
    await evalJs(pageSrc(PG.fragClick, '[data-dl-test]'));
    await sleep(2500);
    b = await evalJs(pageSrc(PG.fragDlState));
    check(/测试成功/.test(b && b.testResult) && b.testResult.includes(MOCK + '/dl/ok.json'),
      '★ 测试上传成功且回显下载地址（' + JSON.stringify((b && b.testResult || '').slice(0, 120)) + '）');
    check(mockLog.uploadPosts === upBefore + 1 && mockLog.lastUploadName.includes('test.json'),
      '防空转：mock 真收到 1 次 POST 且文件名是 test.json（' + JSON.stringify(mockLog.lastUploadName) + '）');

    /* ================= C. 分享口令（源 → 口令） ================= */
    console.log('\n【C 分享口令（源 → 口令，端到端）】');
    await nav('#/source-mgr', 2500);
    check(await evalJs(pageSrc(PG.fragExists, '[data-pp-open]')), '★ 工具栏有「🔗 口令导入」按钮');
    /**
     * ⚠️ 必须**轮询等**这一行出现：`#/source-mgr` 挂载后 `loadMeta()` 要拉 502 条源
     * 再渲染表格，2.5s 的固定等待**不够**（本轮实测就栽在这里：第一次能找到、
     * 第二次返回 `no-row`）—— 固定 sleep 会变成随机假失败。
     */
    const c1pos = await waitFor(async () => {
      const p = await evalJs(pageSrc(PG.fragOpsOpen, '分享源甲'));
      return p && typeof p === 'object' ? p : null;
    }, 15000);
    check(!!c1pos, '找到「分享源甲」行的 ⋯ 按钮（' + JSON.stringify(c1pos) + '）');
    if (!c1pos) {
      const diag = await evalJs(pageSrc(PG.fragRowsDiag, '分享源甲'));
      console.log('      诊断：' + JSON.stringify(diag));
    }
    if (c1pos) await clickAt(c1pos.x, c1pos.y);
    const c1b = await evalJs(pageSrc(PG.fragOpsItems));
    check(c1b.exists && c1b.items.some((t) => t.includes('分享口令')),
      '★ ⋯ 菜单里有「📤 分享口令…」（' + JSON.stringify(c1b.items) + '）');

    const upBefore2 = mockLog.uploadPosts;
    const c2pos = await evalJs(pageSrc(PG.fragOpsClick, '分享口令'));
    check(!!c2pos && typeof c2pos === 'object', '定位「分享口令」菜单项（' + JSON.stringify(c2pos) + '）');
    if (c2pos && typeof c2pos === 'object') await clickAt(c2pos.x, c2pos.y);
    const c3 = await waitFor(async () => {
      const s = await evalJs(pageSrc(PG.fragShareState));
      return s && (s.ok || s.fail) ? s : null;
    }, 20000);
    check(!!c3 && !!c3.ok, '★ 分享成功（' + JSON.stringify(c3 && c3.ok) + '）');
    check(!!c3 && c3.passphrase.startsWith('复制口令到阅读导入'),
      '★ 拿到口令（前 30 字：' + JSON.stringify((c3 && c3.passphrase || '').slice(0, 30)) + '）');
    check(!!c3 && c3.url === MOCK + '/dl/ok.json',
      '★ 下载地址 = mock 地址（源 json 真上传 + 规则真求值）：' + JSON.stringify(c3 && c3.url));
    check(mockLog.uploadPosts === upBefore2 + 1 && mockLog.lastUploadBytes > 100,
      '防空转：mock 收到 1 次上传且报文 ' + mockLog.lastUploadBytes + ' 字节（不是空传）');
    check(!mockLog.lastUploadName.includes('test.json'),
      '防空转：这次传的不是 test.json，而是源文件（' + JSON.stringify(mockLog.lastUploadName) + '）');
    const REAL_PP = (c3 && c3.passphrase) || '';

    /* ================= D. 口令导入（口令 → 源） ================= */
    console.log('\n【D 口令导入（口令 → 源，闭环）】');
    await evalJs(pageSrc(PG.fragClick, '.mask'));
    await sleep(400);
    const d0 = await evalJs(pageSrc(PG.fragClick, '[data-pp-open]'));
    check(d0 === 'ok', '打开口令导入对话框（' + d0 + '）');
    await sleep(400);
    await evalJs(pageSrc(PG.fragSetTextarea, '[data-pp-input]', REAL_PP));
    await sleep(400);
    let d = await evalJs(pageSrc(PG.fragPpState));
    check(!!d && !!d.decoded && /书源/.test(d.decoded),
      '★★ 真口令被识别为「书源」（' + JSON.stringify((d && d.decoded || '').slice(0, 120)) + '）');
    check(!!d && d.decoded.includes(MOCK + '/dl/ok.json'),
      '★★ 口令还原出的地址 = 当初上传的下载地址 —— encode/decode 端到端往返成立');

    const d1 = await evalJs(pageSrc(PG.fragClick, '[data-pp-fetch]'));
    check(d1 === 'ok', '点「抓取并预览」（' + d1 + '）');
    const d2 = await waitFor(async () => {
      const s = await evalJs(pageSrc(PG.fragPpState));
      return s && s.valid >= 0 ? s : null;
    }, 15000);
    check(!!d2 && d2.valid === 1,
      '★ 抓取到 1 条新源（新增=' + (d2 && d2.valid) + '，重复=' + (d2 && d2.duplicates) + '）');

    await evalJs(pageSrc(PG.fragClick, '[data-pp-import]'));
    await sleep(2500);
    const srcAfter = ((await (await fetch(APP + '/api/sources')).json()).sources ?? []);
    check(srcAfter.length === srcBefore.length + 1,
      '★ 导入后服务端多 1 条源（' + srcBefore.length + ' → ' + srcAfter.length + '）');
    check(srcAfter.some((s) => s.name === '口令源乙'),
      '★ 新源名正确（' + JSON.stringify(srcAfter.map((s) => s.name)) + '）');

    const dClose = await evalJs(pageSrc(PG.fragText, '.src-msg'));
    check(/导入完成 · 新增 1/.test(dClose),
      '★ 导入成功后对话框**自动关闭**并回到列表页给结果条（' + JSON.stringify(dClose.slice(0, 60)) + '）');

    /* ================= E. 解码分类（对偶） ================= */
    console.log('\n【E 解码分类（对偶断言）】');
    /**
     * ★★ 必须先**重新打开**对话框：`SourceManagerView.onImported` 在导入成功后会把
     * `ppOpen = false`（正确 UX —— 导完就收），所以 D 组结束时 `[data-pp-input]` 已经从
     * DOM 里消失。不重开的话 E 组每个 `fragSetTextarea` 都返回 `no-el`、`fragPpState`
     * 全空 ⇒ 症状看着像「解码分类全坏了」，真因只是**对话框没开**（本轮实测 4 条假失败）。
     */
    await evalJs(pageSrc(PG.fragClick, '[data-pp-open]'));
    const ppBack = await waitFor(async () => {
      const s = await evalJs(pageSrc(PG.fragPpState));
      return s && s.open ? s : null;
    }, 8000);
    check(!!ppBack, '防空转：重新打开口令导入对话框（E 组需要的输入框回来了）');

    const jh = REAL_PP.replace('！sy©', '！jh©');
    check(jh !== REAL_PP && jh.includes('！jh©'),
      '防空转：构造「替换规则」口令成功（**只改了类型那两个字**，其余照抄）');
    await evalJs(pageSrc(PG.fragSetTextarea, '[data-pp-input]', jh));
    await sleep(400);
    d = await evalJs(pageSrc(PG.fragPpState));
    /**
     * ★ `data-pp-unsupported` 是**嵌在** `data-pp-decoded` 里的（见组件模板 161~169 行）：
     * 解码本身是**成功**的（类型 = `jh`），所以「识别为 🧹 替换规则 + 下载地址」照常显示，
     * 不支持只是在这一块里多加一行警告 —— **不能**断言 `decoded === ''`（那是写错的断言）。
     * 真正要钉的是「路有没有被堵死」：`importableType=false` ⇒ 抓取与导入都必须点不动。
     */
    check(!!d && !!d.unsupported && /替换规则/.test(d.unsupported) && /替换规则/.test(d.decoded || ''),
      '★ 类型门控：`jh` 口令提示「只能导入书源口令」（' + JSON.stringify((d && d.unsupported || '').slice(0, 90)) + '）');
    check(!!d && d.fetchDisabled === true,
      '★ 类型门控配套：「抓取并预览」也一并禁用（识别出来但没通道 ⇒ 不该让人白点，`#298c`）');

    // 过期：把 7 位过期戳换成昨天的
    const yst = String(Date.now() - 86400000).slice(0, 7);
    const expired = REAL_PP.replace(/©\d{7}¥/, '©' + yst + '¥');
    check(expired !== REAL_PP && expired.includes('©' + yst + '¥'),
      '防空转：构造「过期」口令成功（过期戳 → ' + yst + '，实测 ' + new Date(Number(yst) * 1e6).toISOString().slice(0, 10) + '）');
    await evalJs(pageSrc(PG.fragSetTextarea, '[data-pp-input]', expired));
    await sleep(400);
    d = await evalJs(pageSrc(PG.fragPpState));
    check(!!d && /已过期/.test(d.decodeFail),
      '★ 过期口令提示「已过期」（' + JSON.stringify((d && d.decodeFail || '').slice(0, 90)) + '）');

    await evalJs(pageSrc(PG.fragSetTextarea, '[data-pp-input]', '这是一段随便写的文字，根本不是口令'));
    await sleep(400);
    d = await evalJs(pageSrc(PG.fragPpState));
    check(!!d && /不是一段分享口令/.test(d.decodeFail),
      '★ 垃圾文本提示「不是一段分享口令」（' + JSON.stringify((d && d.decodeFail || '').slice(0, 90)) + '）');
    check(!!d && d.fetchDisabled === true,
      '★ 解码没过时「抓取并预览」是禁用的（不让人对着错误输入白点）');

    console.log('\n===== 结果：' + pass + ' 过 / ' + fail + ' 败 =====');
    process.exitCode = fail ? 1 : 0;
  } finally {
    try { server.kill(); } catch {}
    try { chrome.kill(); } catch {}
    try { mockSrv.close(); } catch {}
  }
}

main().catch((e) => { console.error('探针异常：', e); process.exit(2); });
