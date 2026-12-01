/**
 * `@yuedu/sidecar-py` —— CPython 侧车客户端（`#891` E 阶段）
 *
 * 与 `@yuedu/sidecar-jvm` 同一套分层：本包只负责「把 Python 进程跑起来，
 * 把按行 JSON 协议变成 Promise」，不认识 TVBox、不解析站点字段。
 *
 * ## 运行时从哪来（按优先级）
 * 1. 显式传入 `python`（测试/运维）；
 * 2. `YUEDU_PYTHON` 环境变量；
 * 3. 随包/随仓库放置的 `assets/runtime/python/python.exe`；
 * 4. PATH 里的 `python` / `python3` / `py -3`；
 * 5. 都没有时**首次用到才下载** python.org 嵌入包（≈11MB，缓存在 `cacheDir/python`）。
 *
 * ## 为什么 stdlib 之外还要 wheel
 * 语料里 45 次 `from Crypto...`、以及大量 `from lxml import etree`。
 * 不装 pycryptodome 的源会明确报「该源依赖 pycryptodome」；装了就能跑 AES/RSA 类 spider。
 * lxml 按运行时 CPython 次版本选 wheel（无 abi3）。wheel 是 zip，
 * 直接解压到 `cacheDir/pylibs` 并注入 `PYTHONPATH`，不需要 pip。
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  existsSync, mkdirSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { readZip, safeEntryPath } from '@yuedu/core';

export interface PythonRuntime {
  exe: string;
  prefix: string[];
  version: string;
  source: 'explicit' | 'env' | 'bundled' | 'path' | 'embed';
}

export interface ResolvePythonOptions {
  /** 显式可执行文件路径（`python` / `python.exe` 均可） */
  python?: string;
  /** 随包运行时目录（其下有 `python.exe` / `python3`） */
  bundledDir?: string;
  /** 下载缓存根 */
  cacheDir?: string;
  env?: Record<string, string | undefined>;
  /** 未找到时是否下载嵌入版（默认 true） */
  allowDownload?: boolean;
  onLog?: (msg: string) => void;
}

const EMBED_VERSION = '3.11.9';
const EMBED_URLS = [
  `https://npmmirror.com/mirrors/python/${EMBED_VERSION}/python-${EMBED_VERSION}-embed-amd64.zip`,
  `https://mirrors.huaweicloud.com/python/${EMBED_VERSION}/python-${EMBED_VERSION}-embed-amd64.zip`,
];

/** 兼容 Node 18+ 的下载：优先 fetch，失败回落 curl（与 sidecar-jvm/libs.ts 同口径） */
async function downloadBytes(url: string): Promise<Buffer> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  } catch (e) {
    const { execFileSync } = await import('node:child_process');
    try {
      return execFileSync('curl', ['-sS', '-fL', '--retry', '2', '--connect-timeout', '15', '--max-time', '300', url], {
        maxBuffer: 64 * 1024 * 1024,
        timeout: 320_000,
      }) as Buffer;
    } catch {
      throw e instanceof Error ? e : new Error(String(e));
    }
  }
}

function probePython(exe: string, prefix: string[], source: PythonRuntime['source']): PythonRuntime | undefined {
  try {
    const out = spawnSync(exe, [...prefix, '--version'], { encoding: 'utf8', timeout: 8_000 });
    if (out.status !== 0) return undefined;
    const text = `${out.stdout ?? ''}${out.stderr ?? ''}`.trim();
    const m = /Python\s+(3\.\d+)\.\d+/.exec(text);
    if (!m) return undefined;
    const minor = Number((m[1] ?? '3.0').split('.')[1]);
    if (!Number.isFinite(minor) || minor < 8) return undefined;
    return { exe, prefix, version: text, source };
  } catch {
    return undefined;
  }
}

/** 解压嵌入版 Python，并把资产/wheel 目录写进 `_pth`（嵌入版默认隔离 sys.path） */
async function ensureEmbedPython(cacheDir: string, onLog?: (m: string) => void): Promise<string> {
  const dir = join(cacheDir, 'python');
  const exe = join(dir, process.platform === 'win32' ? 'python.exe' : 'python3');
  if (existsSync(exe)) return exe;

  onLog?.(`下载 CPython 嵌入运行时 ${EMBED_VERSION}（约 11MB）…`);
  let buf: Buffer | undefined;
  let lastErr: unknown;
  for (const url of EMBED_URLS) {
    try {
      buf = await downloadBytes(url);
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!buf) throw new Error(`CPython 嵌入运行时下载失败：${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
  const z = readZip(buf);
  if (!z.ok) throw new Error(`CPython 嵌入包不是有效 zip：${z.reason ?? ''}`);
  mkdirSync(dir, { recursive: true });
  for (const e of z.entries) {
    const rel = safeEntryPath(e.name);
    if (!rel) continue;
    const dest = join(dir, rel);
    mkdirSync(join(dest, '..'), { recursive: true });
    writeFileSync(dest, e.data);
  }
  // 嵌入包的 _pth 只加载列出的路径；runner.py 启动后会再注入资产与 wheel 目录
  if (!existsSync(exe)) throw new Error(`CPython 嵌入包解压后找不到 ${exe}`);
  return exe;
}

/** 找一个可用的 CPython 3.8+；都找不到时按需下载嵌入版 */
export async function resolvePython(opts: ResolvePythonOptions = {}): Promise<PythonRuntime> {
  const env = opts.env ?? process.env;
  const explicit = opts.python ?? env['YUEDU_PYTHON'];
  if (explicit) {
    const hit = probePython(explicit, [], 'explicit');
    if (hit) return hit;
    throw new Error(`指定的 Python 不可用：${explicit}（需要 CPython 3.8+）`);
  }

  const bundledDir = opts.bundledDir ?? resolve(process.cwd(), 'runtime', 'python');
  const bundled = process.platform === 'win32' ? join(bundledDir, 'python.exe') : join(bundledDir, 'python3');
  if (existsSync(bundled)) {
    const hit = probePython(bundled, [], 'bundled');
    if (hit) return hit;
  }

  for (const name of ['python', 'python3']) {
    const hit = probePython(name, [], 'path');
    if (hit) return hit;
  }
  if (process.platform === 'win32') {
    const hit = probePython('py', ['-3'], 'path');
    if (hit) return hit;
  }

  if (opts.allowDownload !== false && process.platform === 'win32') {
    const cacheDir = opts.cacheDir ?? join(tmpdir(), 'yuedu-sidecar-py');
    const exe = await ensureEmbedPython(cacheDir, opts.onLog);
    const hit = probePython(exe, [], 'embed');
    if (hit) return hit;
  }

  throw new Error(
    '未找到 CPython 3.8+：请安装 Python 并把它加到 PATH，或设置 YUEDU_PYTHON；'
    + 'Windows 也可以允许首次下载嵌入式运行时（约 11MB）',
  );
}

/** pycryptodome wheel（cp35-abi3 对 3.8+ 通用）；后台下载一次，解压即用 */
const CRYPTO_WHEEL: Partial<Record<NodeJS.Platform, { file: string; url: string }>> = {
  win32: {
    file: 'pycryptodome-3.20.0-cp35-abi3-win_amd64.whl',
    url: 'https://pypi.tuna.tsinghua.edu.cn/packages/1f/90/d131c0eb643290230dfa4108b7c2d135122d88b714ad241d77beb4782a76/pycryptodome-3.20.0-cp35-abi3-win_amd64.whl',
  },
};

/**
 * lxml wheel：`base.spider.html()` 与大量 `from lxml import etree` 的源直接依赖它。
 *
 * ⚠️ lxml **没有 abi3 wheel**，每个 CPython 次版本一个二进制（cp38…cp312），
 * 所以不能只钉死一个文件——按运行时版本选。wheel 自带 libxml2/libxslt DLL，
 * 解压到 `pylibs` 即可 `import`（实测 cp311：wheel 3.8MB / 解压 8.5MB）。
 * lxml 5.2.2 是最后一个覆盖 cp38–cp312 的稳定版；cp313 暂无（如实跳过，不影响无 lxml 的源）。
 */
const LXML_VERSION = '5.2.2';
const LXML_WHEELS: Record<string, { file: string; url: string }> = {
  cp38: {
    file: `lxml-${LXML_VERSION}-cp38-cp38-win_amd64.whl`,
    url: `https://pypi.tuna.tsinghua.edu.cn/packages/be/4b/6ca2d2e16a1b78a8a3ec18f5e586044c3903c3967411e7a9e37cb4727c6d/lxml-${LXML_VERSION}-cp38-cp38-win_amd64.whl`,
  },
  cp39: {
    file: `lxml-${LXML_VERSION}-cp39-cp39-win_amd64.whl`,
    url: `https://pypi.tuna.tsinghua.edu.cn/packages/78/c7/0479936ae05ec99a855cea94fcedfa6b3b2d642689e52122722811f54afe/lxml-${LXML_VERSION}-cp39-cp39-win_amd64.whl`,
  },
  cp310: {
    file: `lxml-${LXML_VERSION}-cp310-cp310-win_amd64.whl`,
    url: `https://pypi.tuna.tsinghua.edu.cn/packages/5b/bc/51530ee31e3ce25634ed790e38a62ffaea6507befd73b51926e19ce794f9/lxml-${LXML_VERSION}-cp310-cp310-win_amd64.whl`,
  },
  cp311: {
    file: `lxml-${LXML_VERSION}-cp311-cp311-win_amd64.whl`,
    url: `https://pypi.tuna.tsinghua.edu.cn/packages/04/19/d6aa2d980f220a04c91d4de538d2fea1a65535e7b0a4aec0998ce46e3667/lxml-${LXML_VERSION}-cp311-cp311-win_amd64.whl`,
  },
  cp312: {
    file: `lxml-${LXML_VERSION}-cp312-cp312-win_amd64.whl`,
    url: `https://pypi.tuna.tsinghua.edu.cn/packages/58/16/99b03974974537c8c786fb98183d7c213ceb16e71205174a29ae869ca988/lxml-${LXML_VERSION}-cp312-cp312-win_amd64.whl`,
  },
};

/** `Python 3.11.9` → `cp311`（选 lxml wheel 用） */
function wheelTagOf(version: string): string | undefined {
  const m = /Python\s+3\.(\d+)\./.exec(version);
  return m ? `cp3${m[1]}` : undefined;
}

export interface PyLibsOptions {
  dir: string;
  enabled?: boolean;
  /** 已解析的运行时版本（`Python 3.11.9`），决定装哪个 lxml 二进制 */
  pythonVersion?: string;
  onLog?: (msg: string) => void;
}

/** 下载并解压一个 wheel 到 `dir`（marker 存在则跳过） */
async function installWheel(spec: { file: string; url: string }, dir: string, label: string,
  onLog?: (msg: string) => void): Promise<boolean> {
  const marker = join(dir, `.${spec.file}.installed`);
  if (existsSync(marker)) return true;
  try {
    mkdirSync(dir, { recursive: true });
    onLog?.(`下载 ${spec.file}（${label}）…`);
    const buf = await downloadBytes(spec.url);
    const z = readZip(buf);
    if (!z.ok) throw new Error(z.reason ?? 'wheel 不是有效 zip');
    for (const e of z.entries) {
      const rel = safeEntryPath(e.name);
      if (!rel || rel.includes('.dist-info/')) continue;
      const dest = join(dir, rel);
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, e.data);
    }
    writeFileSync(marker, String(Date.now()));
    return true;
  } catch (e) {
    onLog?.(`${label} 安装失败（不影响未使用该库的源）：${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/** 确保第三方 wheel（Crypto + 按版本匹配的 lxml）解压到 `dir`（失败不致命） */
export async function ensurePyLibs(opts: PyLibsOptions): Promise<string | undefined> {
  if (opts.enabled === false) return undefined;
  if (process.platform !== 'win32') {
    opts.onLog?.(`当前平台 ${process.platform} 未配置第三方 wheel，跳过`);
    return undefined;
  }
  const dir = resolve(opts.dir);
  const crypto = CRYPTO_WHEEL[process.platform];
  if (crypto) await installWheel(crypto, dir, 'Crypto 支持', opts.onLog);
  const tag = opts.pythonVersion ? wheelTagOf(opts.pythonVersion) : undefined;
  const lxml = tag ? LXML_WHEELS[tag] : undefined;
  if (lxml) {
    await installWheel(lxml, dir, 'lxml/etree', opts.onLog);
  } else {
    // 不静默：用户看到「ModuleNotFoundError: lxml」时能对上这行日志
    opts.onLog?.(`运行时 ${opts.pythonVersion ?? '未知'} 没有匹配的 lxml wheel（支持 cp38–cp312），跳过`);
  }
  return existsSync(dir) ? dir : undefined;
}

export interface PySidecarOptions {
  /** 资产目录：其下有 `runner.py`、`base/`、`requests/` */
  assetsDir?: string;
  /** 运行时缓存根（嵌入版 Python / wheel） */
  cacheDir?: string;
  /** 要加载的蜘蛛脚本绝对路径 */
  scriptPath: string;
  /** 脚本里的类名（默认 `Spider`） */
  className?: string;
  python?: string;
  bundledDir?: string;
  /** 是否尝试安装第三方 wheel（Crypto + lxml，默认 true；失败不影响不用这些库的源） */
  crypto?: boolean;
  callTimeoutMs?: number;
  startTimeoutMs?: number;
  onStderr?: (line: string) => void;
  onLog?: (msg: string) => void;
}

export interface PySidecar {
  readonly running: boolean;
  readonly python: PythonRuntime;
  start(): Promise<void>;
  /** `args` 不含 ext；extend 会作为 args[0] 注入（与 Win-box 契约一致） */
  call(req: { method: string; args?: unknown[]; extend?: string }): Promise<string>;
  lastStderr(): string | undefined;
  dispose(): void;
}

function isTracebackNoise(line: string): boolean {
  return /^\s*File\s+"/.test(line) || /^\s*[A-Za-z_]\w*\s*=/.test(line) || /^\s+\^+\s*$/.test(line);
}

export function createPySidecar(opts: PySidecarOptions): PySidecar {
  const assetsDir = resolve(opts.assetsDir ?? join(process.cwd(), 'packages', 'sidecar-py', 'assets'));
  const runner = join(assetsDir, 'runner.py');
  const scriptPath = resolve(opts.scriptPath);
  const className = opts.className ?? 'Spider';
  const cacheDir = resolve(opts.cacheDir ?? join(tmpdir(), 'yuedu-sidecar-py'));
  const callTimeoutMs = opts.callTimeoutMs ?? 20_000;
  const startTimeoutMs = opts.startTimeoutMs ?? 30_000;
  const log = (m: string): void => opts.onLog?.(`[py] ${m}`);

  let runtime: PythonRuntime | undefined;
  let libsDir: string | undefined;
  let proc: ChildProcess | undefined;
  let seq = 0;
  let buf = '';
  let lastErr: string | undefined;
  const pending = new Map<string, {
    resolve: (v: string) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  }>();
  let ready: { ok: true } | { ok: false; error: string } | undefined;
  let readyWaiters: Array<(v: { ok: boolean; error?: string }) => void> = [];

  const settleReady = (v: { ok: boolean; error?: string }): void => {
    ready = v.ok ? { ok: true } : { ok: false, error: v.error ?? '未知错误' };
    for (const w of readyWaiters) w(v);
    readyWaiters = [];
  };

  const handleLine = (line: string): void => {
    if (!line.trim()) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      opts.onStderr?.(`非 JSON 响应：${line.slice(0, 200)}`);
      return;
    }
    if (msg['ready'] !== undefined) {
      settleReady({ ok: Boolean(msg['ready']), ...(typeof msg['error'] === 'string' ? { error: msg['error'] } : {}) });
      return;
    }
    const id = String(msg['id'] ?? '');
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    const ok = Boolean(msg['ok']);
    const data = String(msg['data'] ?? '');
    if (ok) p.resolve(data);
    else p.reject(new Error(data || '蜘蛛调用失败'));
  };

  const api: PySidecar = {
    get running() { return !!proc && proc.exitCode === null; },
    get python() {
      if (!runtime) throw new Error('Python 运行时尚未解析（先 start）');
      return runtime;
    },
    lastStderr: () => lastErr,

    async start() {
      if (api.running) return;
      if (!existsSync(runner)) throw new Error(`找不到 runner.py：${runner}`);
      if (!existsSync(scriptPath)) throw new Error(`蜘蛛脚本不存在：${scriptPath}`);
      runtime = await resolvePython({
        ...(opts.python ? { python: opts.python } : {}),
        ...(opts.bundledDir ? { bundledDir: opts.bundledDir } : {}),
        cacheDir,
        ...(opts.onLog ? { onLog: opts.onLog } : {}),
      });
      libsDir = await ensurePyLibs({
        dir: join(cacheDir, 'pylibs'),
        pythonVersion: runtime.version,
        ...(opts.crypto === false ? { enabled: false } : {}),
        ...(opts.onLog ? { onLog: opts.onLog } : {}),
      });
      log(`使用 ${runtime.source} Python：${runtime.version}`);

      proc = spawn(runtime.exe, [...runtime.prefix, runner, '-serve', scriptPath, className], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          ...(libsDir ? { YUEDU_PY_LIBS: libsDir } : {}),
        },
      });
      proc.stdout?.setEncoding('utf8');
      proc.stdout?.on('data', (chunk: string) => {
        buf += chunk;
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) handleLine(l);
      });
      proc.stderr?.on('data', (chunk: Buffer) => {
        const keepStack = Boolean(process.env['SPIDER_DEBUG']);
        for (const raw of chunk.toString('utf8').split('\n')) {
          const line = raw.trimEnd();
          if (!line || (!keepStack && isTracebackNoise(line))) continue;
          lastErr = line.slice(0, 500);
          opts.onStderr?.(lastErr);
        }
      });

      const exited = new Promise<never>((_, bad) => {
        proc?.once('error', (e) => bad(new Error(`Python 启动失败：${e.message}`)));
        proc?.once('exit', (code) => {
          if (ready?.ok) {
            // 已就绪后的退出：让所有 pending 失败，不静默等到超时
            for (const [id, p] of pending) {
              clearTimeout(p.timer);
              p.reject(new Error(`Python 侧车已退出（${code}）：${lastErr ?? ''}`));
              pending.delete(id);
            }
            return;
          }
          bad(new Error(`Python 提前退出（${code}）：${lastErr ?? ''}`));
        });
      });

      const readyP = new Promise<{ ok: boolean; error?: string }>((ok) => readyWaiters.push(ok));
      const timer = setTimeout(() => {
        settleReady({ ok: false, error: `侧车启动超时 ${startTimeoutMs}ms：${lastErr ?? ''}` });
      }, startTimeoutMs);
      try {
        const r = await Promise.race([readyP, exited]);
        clearTimeout(timer);
        if (!r.ok) throw new Error(`蜘蛛脚本加载失败：${r.error ?? ''}`);
      } catch (e) {
        clearTimeout(timer);
        api.dispose();
        throw e;
      }
    },

    call(req) {
      if (!proc || !proc.stdin) return Promise.reject(new Error('Python 侧车未启动'));
      const id = String(++seq);
      const line = JSON.stringify({
        id,
        method: req.method,
        args: [req.extend ?? '', ...(req.args ?? [])],
      });
      return new Promise<string>((ok, bad) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          bad(new Error(`侧车调用超时 ${callTimeoutMs}ms：${req.method}`));
        }, callTimeoutMs);
        pending.set(id, { resolve: ok, reject: bad, timer });
        proc!.stdin!.write(`${line}\n`, 'utf8');
      });
    },

    dispose() {
      if (!proc) return;
      try { proc.stdin?.write('{"quit":true}\n'); } catch { /* 已关闭 */ }
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('侧车已关闭'));
      }
      pending.clear();
      proc.kill();
      proc = undefined;
      ready = undefined;
    },
  };

  return api;
}

/** 测试/诊断：读取资产是否齐全 */
export function isUsablePyAssets(dir: string): boolean {
  return existsSync(join(dir, 'runner.py')) && existsSync(join(dir, 'base', 'spider.py'));
}
