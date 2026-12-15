/**
 * `@yuedu/sidecar-jvm` —— Java 侧车进程客户端（`#891` D 阶段 S1）
 *
 * 只做两件事：**把 SpiderRunner 编出来并常驻**，以及**把 JSON 行协议变成 Promise**。
 * 它不认识 TVBox、不认识 dex2jar —— 那是 `engine-tvbox` 的事。
 *
 * 为什么分层：运行时资产（JRE/dex2jar）的变更节奏与站点协议完全不同，
 * 混在一起会让任何一侧的改动都要跑全量回归。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

export interface JvmSidecarOptions {
  /** 运行时资产目录（SpiderRunner.java 放在 assets/ 下） */
  assetsDir?: string;
  /** 编译产物缓存目录（缺省 tmpdir 下按源码哈希建） */
  cacheDir?: string;
  /** java / javac 可执行文件；缺省从 JAVA_HOME 或 PATH 找 */
  java?: string;
  javac?: string;
  /** 单次调用超时（ms） */
  callTimeoutMs?: number;
  /** 启动超时（ms） */
  startTimeoutMs?: number;
  /** 进程 stderr（已折叠 Java 堆栈） */
  onStderr?: (line: string) => void;
  /**
   * `#941` guard 远程配置预热结果缓存文件（**按 jar 隔离**）。
   * 侧车启动时在后台拉一次 `RemoteWexConfig`；失败/超时会写入本文件，
   * 供下一个进程快速降级成「该站未配置」，也避免不同 jar 之间串用结论。
   */
  warmCacheFile?: string;
  /** `#941` 首个 guard 请求最多等待预热的毫秒数（默认 8000；0 表示不等待） */
  warmWaitMs?: number;
  /**
   * `#941` 额外 JVM 参数。脱壳 guard dex 由 dex2jar + 构造器修复产出，
   * 仍保留「调用祖先构造器」这类 DEX 合法但 JVM 校验器不接受的字节码，
   * 需要 `-noverify`（仅本地可信 jar 使用）。
   */
  jvmArgs?: string[];
}

export interface SpiderCall {
  className: string;
  method: string;
  args?: unknown[];
  /**
   * 站点 `ext`：多数 spider 在 `init(context, extend)` 里用它当 API 地址/配置，
   * 不传就等于「不知道要访问哪个站」——实测 `AppYs` 系分类页会直接返回空。
   */
  extend?: string;
  /**
   * `#903` **网盘 cookie 的文件形态**（`{quark:'__pus=…; __puus=…'}``）。
   *
   * 实测（反编译 `CookieLoginDialog` 的静态表）：
   * ```
   * w = {baidu=TVBox/baidu.txt, quark=TVBox/quark_cookie.txt, uc=TVBox/uc_cookie.txt}
   * ```
   * 也就是 App 端扫码后，cookie 被**写进外部存储的文本文件**，spider 再从文件读。
   * 光把它塞进 ext 没用（spider 只认文件）—— 这就是「cookie 明明有效、播放却说失效」的真因。
   */
  panCookies?: Record<string, string>;
  /**
   * `#941` 站点 `ext.prefs` 里的配置（Emby/AList/WebDAV/DiyVod 只读 SharedPreferences）。
   * 侧车在 `Class.forName` / `init` 之前按 `prefsFile` 播种，等价于 App 端用户在配置中心填好。
   */
  prefs?: Record<string, string | number | boolean>;
  /**
   * `#1016` **WebView Cookie 桥**：`{ 主机 | '*': cookie 串 }`。
   *
   * 影视仓的登录态在 App 端由 `android.webkit.CookieManager` 持有（WebView 登录一次），
   * spider 用 `getCookie(url)` 取出来拼请求头。我们是独立 JVM，只能由服务端把
   * 用户为该源配置的 cookie 按主机下发，侧车写进临时文件、桩按 `url` 的主机匹配返回。
   */
  webCookies?: Record<string, string>;
  /** prefs 文件名（缺省 `NewWexFnw_preferences`，由 SpiderRunner 决定） */
  prefsFile?: string;
}

export interface SpiderReply {
  id: string;
  ok: boolean;
  /** 蜘蛛返回的 JSON **字符串**（不是内嵌对象） */
  data: string;
}

export interface JvmSidecar {
  readonly java: string;
  readonly classesDir: string;
  /** 常驻进程是否已启动 */
  readonly running: boolean;
  start(): Promise<void>;
  call(req: SpiderCall): Promise<SpiderReply>;
  /** 追加 jar 到 classpath（S1 用编译好的普通 jar；dex2jar 产物在 S2 接） */
  addJars(...jars: string[]): void;
  /** 折叠后的最近一条 stderr（诊断用） */
  lastStderr(): string | undefined;
  dispose(): void;
}

/** 从 JAVA_HOME 或 PATH 找可执行文件 */
export function findJavaBin(name: 'java' | 'javac' | 'jar', explicit?: string): string {
  if (explicit) return explicit;
  const home = process.env['JAVA_HOME'];
  if (home) {
    const exe = process.platform === 'win32' ? `${name}.exe` : name;
    const p = join(home, 'bin', exe);
    if (existsSync(p)) return p;
  }
  return name; // 交给 PATH 解析
}

/** Java 堆栈行判断（MisaTV 的 JvmStderrFilter 同源思路：只留首行与次数） */
function isStackNoise(line: string): boolean {
  return /^\s*at\s/.test(line)
    || /^\s*\.\.\.\s+\d+\s+more/.test(line)
    || /^\s*Caused by:\s/.test(line);
}

export function createJvmSidecar(opts: JvmSidecarOptions = {}): JvmSidecar {
  const java = findJavaBin('java', opts.java);
  const javac = findJavaBin('javac', opts.javac);
  const assetsDir = opts.assetsDir ?? resolve('assets');
  const runner = join(assetsDir, 'SpiderRunner.java');
  const hash = existsSync(runner)
    ? createHash('sha256').update(readFileSync(runner)).digest('hex').slice(0, 12)
    : 'no-source';
  const cacheDir = opts.cacheDir ?? join(tmpdir(), `yuedu-sidecar-jvm-${hash}`);
  const classesDir = join(cacheDir, 'classes');
  const callTimeoutMs = opts.callTimeoutMs ?? 15_000;
  const startTimeoutMs = opts.startTimeoutMs ?? 30_000;

  const jars: string[] = [];
  const pending = new Map<string, {
    resolve: (r: SpiderReply) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  }>();
  let proc: ChildProcess | undefined;
  let seq = 0;
  let buf = '';
  let lastErr: string | undefined;

  const ensureCompiled = async (): Promise<void> => {
    if (!existsSync(runner)) throw new Error(`找不到 SpiderRunner.java：${runner}`);
    const stamp = join(classesDir, '.compiled');
    if (existsSync(stamp) && statSync(stamp).mtimeMs >= statSync(runner).mtimeMs) return;
    mkdirSync(classesDir, { recursive: true });
    await new Promise<void>((ok, bad) => {
      const c = spawn(javac, ['-encoding', 'UTF-8', '-d', classesDir, runner], { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      c.stderr?.on('data', (d: Buffer) => { err += d.toString('utf8'); });
      c.on('error', (e) => bad(new Error(`javac 启动失败：${e.message}`)));
      c.on('close', (code) => code === 0 ? ok() : bad(new Error(`javac 编译失败（${code}）：${err.slice(0, 500)}`)));
    });
    // 编译成功才落 stamp；否则下次还会重编
    const { writeFileSync } = await import('node:fs');
    writeFileSync(stamp, String(Date.now()));
  };

  const handleLine = (line: string): void => {
    if (!line.trim()) return;
    let reply: SpiderReply;
    try {
      reply = JSON.parse(line) as SpiderReply;
    } catch {
      opts.onStderr?.(`非 JSON 响应：${line.slice(0, 200)}`);
      return;
    }
    const p = pending.get(reply.id);
    if (!p) return; // 迟到的响应（已超时）直接丢弃
    pending.delete(reply.id);
    clearTimeout(p.timer);
    p.resolve(reply);
  };

  const api: JvmSidecar = {
    java,
    get classesDir() { return classesDir; },
    get running() { return !!proc && proc.exitCode === null; },
    lastStderr: () => lastErr,

    async start() {
      if (api.running) return;
      await ensureCompiled();

      const cp = [classesDir, ...jars].join(delimiter);
      const warmArgs = [
        ...(opts.warmCacheFile ? ['--warm-cache', opts.warmCacheFile] : []),
        ...(opts.warmWaitMs !== undefined ? ['--warm-wait', String(opts.warmWaitMs)] : []),
      ];
      proc = spawn(java, [...(opts.jvmArgs ?? []), '-cp', cp, 'SpiderRunner', '--serve', jars.join(';'), ...warmArgs], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      proc.stdout?.setEncoding('utf8');
      proc.stdout?.on('data', (chunk: string) => {
        buf += chunk;
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) handleLine(l);
      });
      proc.stderr?.on('data', (chunk: Buffer) => {
        /**
         * `SPIDER_DEBUG=1` 时**不过滤堆栈帧**：过滤是为了不让批量跑刷屏，
         * 但调试「缺哪个桩」时恰恰只有 ` at xxx.yyy(...)` 这些帧能定位抛出点
         * （实测 AppDrama 的 NoClassDefFoundError: android/graphics/Bitmap 栈全被吃掉）。
         */
        const keepStack = Boolean(process.env['SPIDER_DEBUG']);
        for (const raw of chunk.toString('utf8').split('\n')) {
          const line = raw.trimEnd();
          if (!line || (!keepStack && isStackNoise(line))) continue;
          lastErr = line.slice(0, 500);
          opts.onStderr?.(lastErr);
        }
      });

      await new Promise<void>((ok, bad) => {
        const timer = setTimeout(() => bad(new Error(`侧车启动超时 ${startTimeoutMs}ms：${lastErr ?? ''}`)), startTimeoutMs);
        // 进程能活过一小段时间就算起来（SpiderRunner 就绪后阻塞在 stdin）
        const check = setInterval(() => {
          if (proc && proc.exitCode === null) {
            clearTimeout(timer);
            clearInterval(check);
            ok();
          }
        }, 30);
        proc?.once('error', (e) => {
          clearTimeout(timer);
          clearInterval(check);
          bad(new Error(`java 启动失败：${e.message}`));
        });
        proc?.once('exit', (code) => {
          clearTimeout(timer);
          clearInterval(check);
          bad(new Error(`java 提前退出（${code}）：${lastErr ?? ''}`));
        });
      });
    },

    addJars(...list: string[]) {
      if (api.running) throw new Error('侧车已启动，不能再追加 jar（classpath 在启动时固定）');
      for (const j of list) {
        const p = resolve(j);
        if (!existsSync(p)) throw new Error(`jar 不存在：${p}`);
        if (!jars.includes(p)) jars.push(p);
      }
    },

    call(req: SpiderCall): Promise<SpiderReply> {
      if (!proc || !proc.stdin) return Promise.reject(new Error('侧车未启动'));
      const id = String(++seq);
      const line = JSON.stringify({
        id, className: req.className, method: req.method, args: req.args ?? [], extend: req.extend ?? '',
        ...(req.panCookies && Object.keys(req.panCookies).length ? { panCookies: req.panCookies } : {}),
        ...(req.webCookies && Object.keys(req.webCookies).length ? { webCookies: req.webCookies } : {}),
        ...(req.prefs && Object.keys(req.prefs).length ? { prefs: req.prefs, prefsFile: req.prefsFile ?? '' } : {}),
      });
      return new Promise<SpiderReply>((ok, bad) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          bad(new Error(`侧车调用超时 ${callTimeoutMs}ms：${req.className}.${req.method}`));
        }, callTimeoutMs);
        pending.set(id, { resolve: ok, reject: bad, timer });
        proc!.stdin!.write(`${line}\n`, 'utf8');
      });
    },

    dispose() {
      if (!proc) return;
      try { proc.stdin?.write('quit\n'); } catch { /* 已关闭 */ }
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('侧车已关闭'));
      }
      pending.clear();
      proc.kill();
      proc = undefined;
    },
  };

  return api;
}

export { createJarStore, parseJarRef, type JarStore, type JarRef, type JarStoreOptions } from './jar-store';
export { createDexTool, DEX_CACHE_VERSION, DEX_TOOL_VERSION, type DexTool, type DexToolOptions } from './dex';
export {
  createGuardDexTool,
  guardRealClassOf,
  isDecryptedGuardJar,
  GUARD_DEX_VERSION,
  type GuardDexTool,
  type GuardDexOptions,
} from './guard-dex';
export { ensureLibs, DEFAULT_LIBS, type LibSpec, type LibsOptions } from './libs';
export { ensureStubJar, stubsDirOf, type StubJarOptions } from './stubs';
export { probeJdk, __resetJdkProbeForTest, type JdkProbe } from './jdk';
