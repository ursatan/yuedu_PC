/**
 * `#891` E 阶段：TVBox Python（`.py`）站点的运行时装配（server 侧）
 *
 * 把「站点 api 是什么形态」翻译成「磁盘上哪个脚本」，再交给 `@yuedu/sidecar-py`：
 * ```
 * localpy://<hash>/<file>   → 本地资产（tvbox-assets）
 * http(s)://…/x.py          → 下载到缓存（按 URL 去重）
 * clan://localhost/…        → 本地包内路径
 * ./py/x.py（本地包相对）    → 按包根解析 / 同名兜底
 * ```
 * 时序与 jar 运行时同构：`prepare` 确保脚本与 CPython 进程就绪，`call` 走按行 JSON。
 *
 * 明确不做：网盘 cookie 注入（py 语料里没有 `#893` 那套 `ext` 字段约定）、
 * py 本地代理（`getProxyUrl` 返回空串，播放可直链的源不受影响）。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { PyPrepared, PyRuntime } from '@yuedu/engine-tvbox';
import { createPySidecar, type PySidecar } from '@yuedu/sidecar-py';
import { createHttpClient, type HttpClient } from '@yuedu/core';

import type { TvboxAssetsStore } from './tvbox-assets';
import type { TvboxPackageStore } from './tvbox-package';

export interface PyRuntimeOptions {
  /** 缓存根（建议 `<DATA_DIR>/tvbox-assets`） */
  cacheRoot: string;
  /** `packages/sidecar-py/assets`（runner.py + base/ + requests/） */
  assetsDir: string;
  assets: Pick<TvboxAssetsStore, 'pathOf'>;
  packages: Pick<TvboxPackageStore, 'list' | 'resolveClan'>;
  python?: string;
  /** 是否尝试安装 Crypto wheel（默认 true；失败不影响非 Crypto 源） */
  crypto?: boolean;
  onLog?: (msg: string) => void;
}

export interface TvboxPyRuntime extends PyRuntime {
  dispose(): void;
  stats(): { pools: number; scripts: string[] };
}

/** ext 对象 → JSON 字符串（与 jar 运行时同一个事故：String(obj) = "[object Object]"） */
export function normalizePyExt(ext: unknown): string {
  if (ext === undefined || ext === null) return '';
  if (typeof ext === 'object') return JSON.stringify(ext);
  return String(ext).trim();
}

/** Python 脚本下载出口（R39）：走 core `HttpClient`；curl 仍是失败兜底（保持原语义） */
const pyHttp = createHttpClient();

export async function downloadText(url: string, client: HttpClient = pyHttp): Promise<string> {
  try {
    const r = await client.request(url, { timeout: 60_000 });
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
    return String(r.body);
  } catch (e) {
    const { execFileSync } = await import('node:child_process');
    try {
      return execFileSync('curl', ['-sS', '-fL', '--retry', '2', '--connect-timeout', '15', '--max-time', '120', url], {
        maxBuffer: 16 * 1024 * 1024,
        timeout: 130_000,
        encoding: 'utf8',
      });
    } catch {
      throw e instanceof Error ? e : new Error(String(e));
    }
  }
}

export function createTvboxPyRuntime(opts: PyRuntimeOptions): TvboxPyRuntime {
  const log = (m: string): void => opts.onLog?.(m);
  const pools = new Map<string, { sc: PySidecar; lastUsed: number }>();
  const extByScript = new Map<string, string>();
  const MAX_POOLS = 3;

  const resolveScript = async (api: string): Promise<string> => {
    const raw = String(api ?? '').trim();
    if (!raw) throw new Error('该源没有 api 字段');

    if (/^localpy:\/\//i.test(raw)) {
      const p = opts.assets.pathOf(raw);
      if (!p) throw new Error('本地 Python 资产不存在（请重新导入 .py 文件）');
      return p;
    }

    if (/^https?:\/\//i.test(raw)) {
      const dir = join(opts.cacheRoot, 'py-scripts');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${createHash('sha1').update(raw).digest('hex').slice(0, 16)}-${basename(raw.split('?')[0] ?? 'spider.py')}`);
      if (existsSync(file) && statSync(file).size > 0) return file;
      log(`下载 Python 蜘蛛 ${raw}`);
      const text = await downloadText(raw);
      if (!text.trim()) throw new Error('下载到的 Python 蜘蛛为空');
      writeFileSync(file, text, 'utf8');
      return file;
    }

    if (/^clan:\/\//i.test(raw)) {
      const m = /^clan:\/\/[^/]*\/(.*)$/i.exec(raw);
      const rel = m?.[1] ?? '';
      for (const pkg of opts.packages.list()) {
        const p = opts.packages.resolveClan(pkg.id, rel);
        if (p) return p;
      }
      throw new Error('本地包内找不到该 Python 蜘蛛（可能未安装对应本地包）');
    }

    if (existsSync(raw)) return raw;

    // 本地包里的相对写法（`./py/x.py`）：按包根解析，再按文件名兜底
    const rel = raw.replace(/^\.\//, '');
    for (const pkg of opts.packages.list()) {
      for (const cand of [rel, basename(rel)]) {
        const p = opts.packages.resolveClan(pkg.id, cand);
        if (p) return p;
      }
    }
    throw new Error(`Python 蜘蛛地址无法解析：${raw.slice(0, 80)}`);
  };

  const disposePool = (scriptPath: string): void => {
    const hit = pools.get(scriptPath);
    if (!hit) return;
    hit.sc.dispose();
    pools.delete(scriptPath);
  };

  const ensurePool = async (scriptPath: string): Promise<PySidecar> => {
    const hit = pools.get(scriptPath);
    if (hit && hit.sc.running) {
      hit.lastUsed = Date.now();
      return hit.sc;
    }
    if (hit) disposePool(scriptPath);
    if (pools.size >= MAX_POOLS) {
      const victim = [...pools.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (victim) disposePool(victim[0]);
    }
    const sc = createPySidecar({
      assetsDir: opts.assetsDir,
      cacheDir: opts.cacheRoot,
      scriptPath,
      ...(opts.python ? { python: opts.python } : {}),
      ...(opts.crypto === false ? { crypto: false } : {}),
      onStderr: (line) => log(`[py] ${line}`),
      onLog: log,
    });
    await sc.start();
    pools.set(scriptPath, { sc, lastUsed: Date.now() });
    log(`[py] 新建进程（池内 ${pools.size}/${MAX_POOLS}）${basename(scriptPath)}`);
    return sc;
  };

  return {
    stats: () => ({ pools: pools.size, scripts: [...pools.keys()] }),

    async prepare(site) {
      const scriptPath = await resolveScript(String(site.api ?? ''));
      extByScript.set(scriptPath, normalizePyExt(site.ext));
      await ensurePool(scriptPath);
      return { scriptPath, className: 'Spider' };
    },

    async call(prepared: PyPrepared, method, args) {
      const hit = pools.get(prepared.scriptPath);
      if (!hit || !hit.sc.running) throw new Error('Python 侧车未启动（请先调用 prepare）');
      hit.lastUsed = Date.now();
      return hit.sc.call({
        method,
        args,
        extend: extByScript.get(prepared.scriptPath) ?? '',
      });
    },

    dispose() {
      for (const p of [...pools.keys()]) disposePool(p);
    },
  };
}
