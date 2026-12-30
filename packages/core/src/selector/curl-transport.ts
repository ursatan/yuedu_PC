/**
 * `curl` 同步传输实现 —— 从 `selector/js.ts` 拆出的**叶子模块**（R20 拆环）。
 *
 * 它原先住在 `js.ts` 里，而 `js.ts` 又要 import `net/sync-fetch-worker.ts` 的缺省传输，
 * `sync-fetch-worker.ts` 反过来 import 本函数 ⇒ 环。本模块只依赖 `diag/` 与 `net/` 的叶子能力，
 * 不再回指 `js.ts`；对外导出一个不少（`js.ts` 原样 re-export `curlSyncFetch` / `classifySyncFetchFailure`）。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SyncHttpRequest, SyncHttpResponse } from '../contract/sync-http';
import { recordBlock } from '../diag/block-stats';
import { isFreezeProbeEnabled, probeEnter, probeLeave } from '../diag/freeze-probe';
import { parseDnsIpList } from '../net/dns-ip';
import { encodeUrlForCurl } from '../net/url-resolve';

/**
 * `curlSyncFetch` 失败的**分类** —— 纯函数，导出以便单测（不依赖本机能否 spawn 子进程）。
 *
 * ## 为什么要分类（2026-09-29 踩的坑，挂账 `#159`）
 *
 * 原来两类失败共用「静默 `body = ''`」，于是**环境问题伪装成站点问题**：
 * `execFileSync` 起不来 curl（`EBUSY`/`ENOENT`/`EACCES`）时，**所有** `java.ajax` 恒返回空串，
 * 表现成「站点返回空 / 规则报 RULE_PARSE」。我据此把 ⚡Linpx 的失败当成了引擎缺陷，
 * 实际是本环境 spawn 不可用（判据：`[ajax:L1] ← 0 len=0`，而 bash 里 `curl` 是好的）。
 *
 * | 分类 | 判据（Node 官方示例的写法） | 含义 | 处理 |
 * |---|---|---|---|
 * | `'spawn'` | **`err.code` 有值**（`EBUSY`/`ENOENT`/`EACCES`…） | 进程**根本没跑起来** ⇒ 环境问题，且是**全局性**的 | **留痕**（once/进程）+ 给出自查方向 |
 * | `'exit'` | `err.code` 无值（`err.status` 是退出码，如超时 28） | 进程跑了、网络失败 | 静默（语料里成千次，属预期） |
 *
 * 依据：Node 文档 `child_process.execFileSync()` 的官方示例 —— 它以 `err.code` **是否有值**
 * 区分「spawning child process failed」与「exited with non-zero exit code」两种情形。
 * 本机实测（2026-09-29）：spawn 失败时 `code='EBUSY'`、`status=null`、`stdout/stderr=undefined`，与示例一致。
 */
export function classifySyncFetchFailure(e: unknown): 'spawn' | 'exit' {
  const code = (e as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && code !== '' ? 'spawn' : 'exit';
}

/** `'spawn'` 分类的留痕开关（每进程只说一次，避免批量时刷屏） */
let curlSpawnWarned = false;

/**
 * 同步传输实现：**curl 子进程**。
 *
 * ⚠️ **自 `#160`（2026-09-29）起它不再是缺省** —— 缺省是 `defaultSyncFetch`（worker 版，
 * 不依赖子进程，见 `net/sync-fetch-worker.ts`）；本函数保留两用：
 *  1. `YUEDU_SYNC_FETCH=curl` 时的显式选择（回退/对照）；
 *  2. 本机没有 `SharedArrayBuffer`/`Atomics.wait`/`worker_threads` 时的**自动兜底**。
 *
 * 为什么同步：`java.ajax` 在源脚本里是同步语义（`var s = java.ajax(u); JSON.parse(s)`），
 * 而 `HttpClient.request` 是 Promise —— 进程内没有「同步等待 Promise」的干净手段。
 * worker 版用的是 `Atomics.wait` + 共享内存（同一条约束下的另一条路）。
 *
 * 想换成别的 HTTP 栈（或测试打桩）→ 传 `JsEvalOptions.syncFetch`；
 * 需要走注入 HttpClient（代理/mock/统一超时）的脚本请走 worker 池
 * （`HybridEvalOptions.http`，宿主异步 fetch，worker 内同步 RPC 回宿主）。
 */
export function curlSyncFetch(req: SyncHttpRequest): SyncHttpResponse {
  const secs = Math.max(1, Math.round(req.timeoutMs / 1000));
  // `#387c`：`noRedirect` 时不加 `-L`（curl 默认就不跟随）——与 worker 侧 `redirect:'manual'` 对齐
  const args = ['-s', ...(req.noRedirect ? [] : ['-L']), '--max-time', String(secs), '-X', req.method];
  /**
   * `#742` `dnsIp` → curl 的 `--resolve`（等价语义：只改「域名→地址」，Host/SNI 与证书仍按域名）。
   * 多值只取**第一个合法地址**：curl 这条是 `YUEDU_SYNC_FETCH=curl` / 无 SAB 的兜底通路，
   * 主通路（worker SAB 与注入 HttpClient）都已实现按序切换。
   */
  if (req.dnsIp) {
    const firstIp = parseDnsIpList(req.dnsIp).ips[0];
    if (firstIp) {
      const m = /^[a-zA-Z][a-zA-Z0-9+.\-]*:\/\/([^/?#]+)/.exec(req.url);
      const hostPort = m ? (m[1] ?? '').replace(/^\[|\]$/g, '') : '';
      const defaultPort = /^https:/i.test(req.url) ? '443' : '80';
      const hasPort = /:(\d+)$/.test(hostPort);
      const [h, p] = hasPort ? hostPort.split(':') : [hostPort, defaultPort];
      if (h) args.push('--resolve', `${h}:${p}:${firstIp}`);
    }
  }
  const headerFile = join(tmpdir(), `yuedu-curl-h-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  /**
   * `#614` 二进制模式：curl 的 stdout 会被当文本解码（非法字节变 U+FFFD，不可逆），
   * 所以二进制响应**必须落文件再读**。
   */
  const outFile = req.binary
    ? join(tmpdir(), `yuedu-curl-b-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    : '';
  args.push('-D', headerFile);
  if (outFile) args.push('-o', outFile);
  for (const [k, v] of Object.entries(req.headers)) {
    const val = v == null ? '' : String(v);
    /**
     * ⚠️ **curl 的 `-H 'Name:'` 语义是「删除该头」，不是「发空值头」**（2026-09-22 修，缺陷类AI）。
     * 要真的发出一个空值头必须用**分号**形式 `-H 'Name;'`（curl 文档原文：
     * "If you send the custom header with no-value then its header must be terminated with a semicolon"）。
     *
     * 为什么这条会毁掉一个源（实测 🏷七猫[官方]v3.1 正文 `验签失败 44010120`）：
     * 该源把签名头写成 `{…, 'AUTHORIZATION':'', 'qm-params':''}` 并对**全部字段**算 sign ——
     * 站点按「实际收到的字段集」重算 sign。curl 把两个空值头删掉后，服务端只看到 7 个字段
     * → sign 不一致 → 拒绝。**同一次运行里引擎侧请求（走 undici fetch，空值头能正常发出）却全部正常**
     * —— 于是症状表现为「只有 `java.ajax` 的请求失败」，极易误判成站点改版。
     * 站点侧因果对照（同一签名、只改是否带这两个头）：
     *   · 带 → 200 / 9500 字节（`data.content` 有值）；不带 → 115 字节 `{"code":"44010120","title":"验签失败"}`。
     * 这与 #81（header 规则缺 source）/ 空值头必须保留 是同一族：**空值头是源作者的有意声明**。
     */
    args.push('-H', val === '' ? `${k};` : `${k}: ${val}`);
  }
  if (req.body !== undefined && req.body !== '') args.push('--data-binary', req.body);
  /**
   * ★ **URL 必须 percent-encode 再交给 curl**（`#606`，2026-10-24）。
   *
   * curl 不像 okHttp（上游 `Request.url(String)` → `HttpUrl.get()`）那样把非 ASCII 自动
   * UTF-8 编码：原始中文 URL 给 curl ⇒ `http_code=000`（0 字节）；编码后 ⇒ 200。
   * 语料里常见（`https://<host>/sy/js/G站漫画/jsLib.js`、`…/dy/js/剧迷/loginUrl.js`），
   * 不编码的表现是「请求恒空」，极易误判成站点/规则问题。
   * 判据在 `net/url-resolve.ts` 的 `encodeUrlForCurl`（与 engine-legado 的 jsLib 下载同一份）。
   */
  args.push(encodeUrlForCurl(req.url));
  let body = '';
  const t0 = Date.now();
  try {
    // 二进制走「落文件」，见 outFile 处注释（stdout 直接当 utf-8 会毁字节）
    // `#773`：这条 `execFileSync(curl)` 是主线程同步阻塞，但此前只有 `recordBlock('curl')`
    // （返回后才记）⇒ 冻结窗口里看不出「在等 curl」。补 marker + 慢调用日志（仅探针开启时）。
    probeEnter('curl:sync');
    try {
      body = req.binary
        ? (execFileSync('curl', args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, maxBuffer: 1024 * 1024 }) as unknown as string) ?? ''
        : execFileSync('curl', args, { encoding: 'utf-8', maxBuffer: 32 * 1024 * 1024, windowsHide: true });
    } finally {
      probeLeave();
      const ms = Date.now() - t0;
      if (ms >= 500 && isFreezeProbeEnabled()) {
        console.log(`[curl-sync] ${ms}ms max=${secs}s ${req.method} ${req.url.slice(0, 120)}`);
      }
    }
  } catch (e) {
    const kind = classifySyncFetchFailure(e);
    if (kind === 'spawn' && !curlSpawnWarned) {
      // ★ 环境级失败：**不能静默**（铁律 4）。它会让**所有** java.ajax 恒空，
      //   而症状长得像「站点返回空/规则解析失败」⇒ 极易被误判成源侧或引擎缺陷。
      curlSpawnWarned = true;
      const er = e as { code?: string; message?: string };
      console.warn(
        `[syncfetch] ⚠️ 起不了 curl 子进程（code=${er.code ?? '?'}）：` +
          `**本进程内所有 java.ajax 都会返回空串** ⇒ 表现为「站点返回空 / RULE_PARSE」，` +
          `但真因是环境。自查：① shell 里 \`curl -sS -o /dev/null -w '%{http_code}' https://example.com\` 是否 200；` +
          `② 本机是否禁止子进程（沙箱/杀软/受限环境）。` +
          `绕开办法：让该源的规则脚本走 **worker 池**（worker 的 java.ajax 经 RPC 回宿主异步 fetch，不依赖 curl）。` +
          `首例 URL=${req.url.slice(0, 120)}`,
      );
    }
    if (process.env.YUEDU_DEBUG_SYNCFETCH) {
      const er = e as { status?: number; code?: string; stderr?: unknown; message?: string };
      console.error('[syncfetch] curl 失败', kind, req.method, req.url, 'status=', er.status, 'code=', er.code,
        'msg=', er.message, 'stderr=', String(er.stderr ?? '').slice(0, 200));
    }
    body = '';
  } finally {
    // 埋点：这是「事件循环被同步阻塞」的头号来源，见 diag/block-stats.ts
    recordBlock('curl', Date.now() - t0, `${req.method} ${req.url}`);
  }
  const headers: Record<string, string> = {};
  const setCookie: string[] = [];
  let status = 0;
  try {
    const raw = readFileSync(headerFile, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const m = /^HTTP\/\d[\d.]*\s+(\d{3})/.exec(line);
      if (m) { status = Number(m[1]); continue; } // 重定向时以最后一个响应为准（-L 跟随后的）
      const i = line.indexOf(':');
      if (i <= 0) continue;
      const k = line.slice(0, i).trim().toLowerCase();
      const v = line.slice(i + 1).trim();
      if (k === 'set-cookie') {
        setCookie.push(v);
        headers[k] = headers[k] ? `${headers[k]}\n${v}` : v; // 用 \n 保留多条（对齐 harvestCookies）
        continue;
      }
      headers[k] = v;
    }
  } catch {
    /* 头文件缺失则忽略 */
  } finally {
    try { rmSync(headerFile, { force: true }); } catch { /* ignore */ }
  }
  let bytes: Uint8Array | undefined;
  if (outFile) {
    try {
      bytes = new Uint8Array(readFileSync(outFile));
    } catch {
      bytes = new Uint8Array(0); // 文件没生成（网络失败）⇒ 空字节，调用方按「没取到」处理
    } finally {
      try { rmSync(outFile, { force: true }); } catch { /* ignore */ }
    }
  }
  return { status, headers, setCookie, body, ...(bytes ? { bytes } : {}) };
}
