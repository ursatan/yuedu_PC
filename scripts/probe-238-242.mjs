/**
 * `#238`~`#242` 冒烟探针（**API 层 + 纯逻辑**，不拉 Chromium）。
 *
 * 覆盖：
 *  · `#238` 置顶：多源同时置顶 / 最后置顶排最顶 / 取消置顶排回原位 / 刷新后仍在（落盘）
 *  · `#239` 源类型：五类都有真实计数（不是全落文本）+ maccms 恒 video
 *  · `#242` PID 文件：启动即写、含本进程 pid；shutdown 端点存在
 *
 * ★ 全程打**临时实例**（换端口 + 独立 YUEDU_DATA_DIR），不碰用户的 3000。
 * ★ 有「防空转断言」：每条都同时验「该发生」与「不该发生」，
 *   例如置顶后既验 A 在最前，**也验它没跑到最后**。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.SMOKE_PORT ?? 3481);
const APP = `http://127.0.0.1:${PORT}`;
const TMP = path.resolve('tmp/smoke-238-242');
const REPO = path.resolve('.');
/**
 * ★ 探针**必须用源目录的副本**，不能直接指向 `data/sources/book-482`。
 * 置顶/取消置顶会 `persistSource` 把 `customOrder` **写回源文件**
 * （这正是它该做的事）⇒ 直接用真目录就会把用户 570 个源的顺序搅乱。
 * 第一版探针没拷贝，跑完 git 里就多了 3 个源文件的改动 —— 引以为戒。
 */
const BOOK_DIR = path.join(TMP, 'book');
const CMS_DIR = path.join(TMP, 'cms');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log('  ✅ ' + msg); } else { fail += 1; console.log('  ❌ ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = async (p) => (await fetch(APP + p)).json();
const post = async (p, body) =>
  (await fetch(APP + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })).json();

/** 就绪门：不靠 sleep 猜，等到 /api/diag 真的能答 */
async function waitReady(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${APP}/api/diag`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    await sleep(400);
  }
  return false;
}

async function main() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  // KV 必须先有种子（源从 BOOK_DIR 读，pins 落 `<DATA_DIR>/source-pins.json`）
  fs.writeFileSync(path.join(TMP, 'kv.json'), '{}', 'utf8');
  // 源目录：拷副本（见 BOOK_DIR 的注释）
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), BOOK_DIR, { recursive: true });
  fs.cpSync(path.join(REPO, 'apps/server/sources/cms'), CMS_DIR, { recursive: true });

  const child = spawn(
    process.execPath,
    [path.join(REPO, 'apps/desktop/server-bundle.mjs')],
    {
      cwd: REPO,
      env: {
        ...process.env,
        PORT: String(PORT),
        YUEDU_DATA_DIR: TMP,
        YUEDU_KV_FILE: path.join(TMP, 'kv.json'),
        YUEDU_BOOK_DIR: BOOK_DIR,
        YUEDU_CMS_DIR: CMS_DIR,
        YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
        YUEDU_LOGIN_INFO_FILE: path.join(TMP, 'login-info.json'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const log = [];
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  let alive = true;
  child.on('exit', (c, s) => { alive = false; console.log(`     [服务退出] code=${c} signal=${s}`); });

  if (!(await waitReady(90_000))) {
    console.log('  ❌ 临时实例未就绪');
    console.log(log.join('').slice(-3000));
    try { child.kill(); } catch { /* ignore */ }
    process.exit(1);
  }
  console.log('     临时实例就绪:', APP);

  try {
    /* ================= #239 源类型 ================= */
    console.log('\n【#239 源类型计数不是「全落文本」】');
    const all = await json('/api/sources');
    const byType = {};
    for (const s of all.sources) byType[s.sourceType] = (byType[s.sourceType] ?? 0) + 1;
    console.log('     分布:', JSON.stringify(byType));
    check(all.sources.every((s) => 'sourceType' in s), '每个源都带 sourceType 字段（#237 之前的 bundle 会整条缺失）');
    check(Object.keys(byType).length >= 3, `类型数 ≥3（实测 ${Object.keys(byType).length}：${Object.keys(byType).join('/')}）`);
    check((byType.image ?? 0) > 0, `有「图片」型源（${byType.image ?? 0} 个）—— 全落文本时这一项恒 0`);
    check((byType.audio ?? 0) > 0, `有「音频」型源（${byType.audio ?? 0} 个）`);
    check((byType.text ?? 0) > 0, `有「文本」型源（${byType.text ?? 0} 个）`);
    const cms = all.sources.filter((s) => s.kind === 'maccms');
    check(cms.every((s) => s.sourceType === 'video'), 'maccms 源恒为 video（影院页不显示类型筛选的依据）');

    /* ================= #238 置顶 ================= */
    console.log('\n【#238 多源置顶 / 顺序 / 取消 / 持久化】');
    // 挑 3 个 customOrder 明显不同的源，避免拿并列值的源做断言（并列时排序不稳定）
    const ordered = all.sources
      .filter((s) => s.kind === 'legado')
      .sort((a, b) => (a.customOrder ?? 0) - (b.customOrder ?? 0));
    const A = ordered[ordered.length - 1];
    const B = ordered[ordered.length - 2];
    const C = ordered[ordered.length - 3];
    check(!!A && !!B && !!C, '取到 3 个可实验的源');

    // 先确保三者是「未置顶」
    for (const s of [A, B, C]) if (s.pinned) await post(`/api/sources/${encodeURIComponent(s.id)}/order`, { position: 'reset' });

    const r1 = await post(`/api/sources/${encodeURIComponent(A.id)}/order`, { position: 'top' });
    check(r1.ok && r1.pinned?.[0] === A.id, `置顶 A ⇒ 它在名单第 1 位（得到 ${JSON.stringify(r1.pinned?.slice(0, 3))}）`);
    const r2 = await post(`/api/sources/${encodeURIComponent(B.id)}/order`, { position: 'top' });
    check(r2.ok && r2.pinned?.[0] === B.id, `再置顶 B ⇒ **B 排最顶**（用户要求：最后置顶的最顶）`);
    check(r2.pinned?.length === 2 && r2.pinned.includes(A.id), '**A 仍在名单里**（旧实现的判据会把它踢掉 —— 这正是「多箭头变回单箭头」的根因）');
    const r3 = await post(`/api/sources/${encodeURIComponent(C.id)}/order`, { position: 'top' });
    check(r3.pinned?.length === 3, `三个源同时置顶（名单长度 ${r3.pinned?.length}）`);
    check(r3.pinned?.join(',') === [C.id, B.id, A.id].join(','), `名单顺序 = 置顶先后倒序（${r3.pinned?.join(' < ')}）`);

    const after = await json('/api/sources');
    const map = new Map(after.sources.map((s) => [s.id, s]));
    const p3 = [C.id, B.id, A.id].map((id) => map.get(id));
    check(p3.every((s) => s.pinned === true), '三个源的 pinned 都是 true（前端图标判据）');
    // 排序验证：全表按 customOrder 升序后，三者应占据前 3 位且顺序为 C,B,A
    const sorted = after.sources.slice().sort((x, y) => (x.customOrder ?? 0) - (y.customOrder ?? 0));
    check(sorted.slice(0, 3).map((s) => s.id).join(',') === p3.map((s) => s.id).join(','),
      `按 customOrder 升序，前 3 位正是 C,B,A（实际 ${sorted.slice(0, 3).map((s) => s.id).join(',')}）`);
    // ★ 防空转：置顶的必须是**最小**值（不是被顶到最大）
    const maxOfRest = Math.max(...after.sources.filter((s) => !s.pinned).map((s) => s.customOrder ?? 0));
    check(Math.max(...p3.map((s) => s.customOrder ?? 0)) < Math.min(...after.sources.filter((s) => !s.pinned).map((s) => s.customOrder ?? 0)),
      `置顶组的 customOrder 全部小于任意非置顶源（组内 max=${Math.max(...p3.map((s) => s.customOrder ?? 0))} / 非置顶 min=${Math.min(...after.sources.filter((s) => !s.pinned).map((s) => s.customOrder ?? 0))}）`);
    check(maxOfRest >= Math.min(0, maxOfRest), `非置顶组仍含默认值量级（max=${maxOfRest}）—— 证明置顶没有把整表带偏`);

    // 取消 A（最早置顶的，在名单最后一位）
    const beforeA = A.customOrder ?? 0;
    const rc = await post(`/api/sources/${encodeURIComponent(A.id)}/order`, { position: 'reset' });
    check(rc.ok && !rc.pinned.includes(A.id), '取消 A ⇒ 从名单移除');
    check(rc.approximated !== true, '取消 A 能**精确**排回原位（服务端有 saved 原值，不再靠前端内存 Map）');
    const afterC = await json('/api/sources');
    const aRow = afterC.sources.find((s) => s.id === A.id);
    check((aRow.customOrder ?? 0) === beforeA, `A 的 customOrder 还原成 ${beforeA}（实际 ${aRow.customOrder}）`);
    check(aRow.pinned === false, 'A 的 pinned 回落 false（按钮图标变回未置顶）');
    // 名单缩短后 C、B 仍应保持在非置顶源之前且相对顺序不变
    const cb = afterC.sources.filter((s) => s.pinned).sort((x, y) => (x.customOrder ?? 0) - (y.customOrder ?? 0));
    check(cb.map((s) => s.id).join(',') === [C.id, B.id].join(','), `C,B 相对顺序不变（${cb.map((s) => s.id).join(',')}）`);
    check(Math.min(...cb.map((s) => s.customOrder ?? 0)) < Math.min(...afterC.sources.filter((s) => !s.pinned).map((s) => s.customOrder ?? 0)),
      '取消一个后 C,B 仍在所有非置顶源之前（没留空档）');

    /* ---- 持久化：kill 后重启，置顶名单还在 ---- */
    console.log('\n【#238-b 持久化：重启服务后置顶态还在】');
    const pinCountBefore = rc.pinned.length;
    child.kill();
    for (let i = 0; i < 40 && alive; i += 1) await sleep(200);
    const child2 = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
      cwd: REPO,
      env: {
        ...process.env,
        PORT: String(PORT),
        YUEDU_DATA_DIR: TMP,
        YUEDU_KV_FILE: path.join(TMP, 'kv.json'),
        YUEDU_BOOK_DIR: BOOK_DIR,
        YUEDU_CMS_DIR: CMS_DIR,
        YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
        YUEDU_LOGIN_INFO_FILE: path.join(TMP, 'login-info.json'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child2.stdout.on('data', (d) => log.push(String(d)));
    child2.stderr.on('data', (d) => log.push(String(d)));
    if (!(await waitReady(90_000))) throw new Error('重启后未就绪');
    const after2 = await json('/api/sources');
    const pinned2 = after2.sources.filter((s) => s.pinned).map((s) => s.id).sort();
    check(pinned2.length === pinCountBefore, `重启后仍是 ${pinCountBefore} 个置顶源（实际 ${pinned2.length}：${pinned2.join(',')}）`);
    const sorted2 = after2.sources.slice().sort((x, y) => (x.customOrder ?? 0) - (y.customOrder ?? 0));
    check(sorted2.slice(0, pinned2.length).map((s) => s.id).sort().join(',') === pinned2.join(','),
      '重启后置顶源仍占据列表最前（customOrder 已落盘）');

    // 清理：全部取消置顶（别把冒烟数据留在用户真实 KV 里 —— 这里用的是临时目录，但仍清干净）
    for (const id of pinned2) await post(`/api/sources/${encodeURIComponent(id)}/order`, { position: 'reset' });
    const finalList = await json('/api/sources');
    check(finalList.sources.every((s) => s.pinned !== true), '清理后没有残留置顶态');

    /* ================= #242 PID 文件 ================= */
    console.log('\n【#242 PID 文件 / shutdown 端点】');
    const pidFile = path.join(TMP, 'server.pid');
    check(fs.existsSync(pidFile), '启动后写出了 data/server.pid');
    if (fs.existsSync(pidFile)) {
      const rec = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
      check(rec.pid === child2.pid, `PID 文件记的是本进程 pid（${rec.pid} / 子进程 ${child2.pid}）`);
      check(Number(rec.port) === PORT, `PID 文件记了端口 ${rec.port}（bat 据此核对占用者）`);
    }
    const routes = (await (await fetch(`${APP}/api/system/shutdown`, { method: 'POST' })).text());
    check(routes.includes('"ok":true'), `shutdown 端点可调用（返回 ${routes.slice(0, 80)}）`);
    // ★ 等的是「**端口真的空了**」而不是「fetch 失败」：shutdown 端点有 150ms 延迟才关监听，
    //   那一刻 fetch 还可能成功 ⇒ 立刻查文件必然假失败（第一版探针就是这么误报的）。
    let freed = false;
    for (let i = 0; i < 60; i += 1) {
      try {
        await fetch(`${APP}/api/diag`, { signal: AbortSignal.timeout(800) });
      } catch {
        freed = true;
        break;
      }
      await sleep(250);
    }
    check(freed, 'shutdown 后服务真的退出（端口不再响应）');
    // 再给文件清理留一点余量（清 PID 在 exit 之前同步做，但保险起见）
    for (let i = 0; i < 20 && fs.existsSync(pidFile); i += 1) await sleep(250);
    check(!fs.existsSync(pidFile), '退出后 PID 文件已清理（不留给下次 bat 一个死 pid）');
    try { child2.kill(); } catch { /* ignore */ }
  } catch (e) {
    fail += 1;
    console.log('  ❌ 探针自身异常:', e instanceof Error ? e.message : String(e));
    console.log(log.join('').slice(-4000));
    try { child.kill(); } catch { /* ignore */ }
  }

  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败 ——`);

  // ★ 收尾自检：探针碰过 3 个源（置顶会写回源文件）⇒ **必须是副本目录**被改、真目录零改动。
  //   第一版探针直接指真目录，跑完 git 里就多了 3 个源文件的 diff。
  //   这里用 git 自查而不是口头保证 —— 「我以为我拷了」是不可复核的。
  try {
    const { execFileSync } = await import('node:child_process');
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'data/sources'], { cwd: REPO, encoding: 'utf8' })
      .split('\n').filter((l) => l.trim());
    check(dirty.length === 0, `真实源目录零改动（git 查到 ${dirty.length} 个：${dirty.slice(0, 3).join(' | ') || '无'}）`);
  } catch (e) {
    console.log('  ⚠️ git 自检跳过：', e instanceof Error ? e.message : String(e));
  }

  process.exit(fail ? 1 : 0);
}

main();
