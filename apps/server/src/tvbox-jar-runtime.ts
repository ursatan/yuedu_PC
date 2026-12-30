/**
 * `#891` S6：TVBox jar 站点的运行时装配（server 侧）
 *
 * 把四段能力串成 `JarRuntime`：
 * ```
 * jarStore.ensure(site.jar)      下载/缓存（含 md5 校验）
 *   → isDexJar? dex.convert()      DEX 才需要 dex2jar 转换
 *   → ensureLibs()                json/gson/okhttp/okio/nanohttpd
 *   → ensureStubJar()             Android + catvod 桩
 *   → sidecar.start() + call()    常驻 JVM 反射调用
 * ```
 *
 * ## 为什么 classpath 变化要重启
 * `SpiderRunner` 的 `URLClassLoader` 在启动时固定 jar 列表，运行中追加不了。
 * 换了 jar 就重建进程 —— 单次代价 ~1s，换来的是"不同源之间不串类"这种确定性。
 * 后续可做**按 jar 分池**（同一 jar 的多个源共享一个进程），当前先保证正确。
 */
import { createHash } from 'node:crypto';
import fs, { mkdirSync, readFileSync } from 'node:fs';
import path, { join } from 'node:path';

import { readZip, AssetStore, DEFAULT_ASSET_TTL_DAYS, ttlDaysToMs } from '@yuedu/core';
import { classNameOf, type JarRuntime } from '@yuedu/engine-tvbox';
import { cookieForSite, injectCookieIntoExt, type PanCookies } from './tvbox-cookies';
import { inlineRemoteExt } from './tvbox-ext-remote';
import { extractPrefs, type PrefsValue } from './tvbox-prefs';
import {
  createDexTool,
  createGuardDexTool,
  createJarStore,
  createJvmSidecar,
  ensureLibs,
  ensureStubJar,
  guardRealClassOf,
  isDecryptedGuardJar,
  probeJdk,
  type JvmSidecar,
} from '@yuedu/sidecar-jvm';

export interface JarRuntimeOptions {
  /** 缓存根（建议 `<DATA_DIR>/tvbox-assets`） */
  cacheRoot: string;
  /** `#964` 外部注入的资产索引（服务端要开 `/api/assets/*`，必须与运行时共用同一份） */
  assets?: AssetStore;
  /**
   * `#893`/`#896` 网盘 cookie 读取器（每次 prepare 现读，配置改了不用重启）。
   * `global/bySite` 是用户手填的那一条；`byPan` 是扫码登录拿到的按平台 cookie。
   * 未配置时不注入，spider 会如实报「需网盘 cookie」。
   */
  cookies?: () => { global: string; bySite: Record<string, string>; byPan?: PanCookies };
  /** sidecar 包 assets 目录（其下有 `stubs/` 与 `SpiderRunner.java`） */
  sidecarAssets: string;
  java?: string;
  javac?: string;
  onLog?: (msg: string) => void;
}

export interface JarProxyResult {
  status: number;
  mime: string;
  headers?: Record<string, string>;
  body: Buffer;
}

export interface TvboxJarRuntime extends JarRuntime {
  dispose(): void;
  /** 诊断：当前已加载的 jar */
  currentJar(): string | undefined;
  /** 诊断：池内进程数 / 复用次数 / 新建次数 */
  stats(): { pools: number; reused: number; created: number; jars: string[] };
  /**
   * `#941` 接管 spider 的 `proxy://`：按 TVBox 本地代理约定调用静态
   * `proxy(Map)`（优先 `ProxyOrigin` 分发，其次站点类自己），返回流式响应。
   * 需先 `prepare()` 对应站点。
   */
  proxy(params: Record<string, string>): Promise<JarProxyResult>;
}

/** 判断是 DEX jar（只有 classes.dex）还是普通 JVM jar（有 .class） */
export function isDexJar(path: string): boolean {
  try {
    const z = readZip(readFileSync(path));
    if (!z.ok) return false;
    const names = z.entries.map((e) => e.name);
    const hasClass = names.some((n) => n.endsWith('.class'));
    if (hasClass) return false;
    return names.some((n) => /^classes\d*\.dex$/.test(n));
  } catch {
    return false;
  }
}

/**
 * `#941` 是否是「只有 ARM 原生库的 wexguard 加固 jar」。
 *
 * 这类 jar 的 Java 层只是空壳（`classes.dex` 里全是 `csp_*Guard` 转发类），
 * 真正逻辑在加密的 `assets/wexshinidie.guard` 里，由 `assets/wexguard_v7.so`
 * （ARM32）/`wexguard_v8.so`（ARM64）在 `DexNative.<clinit>` 里解密后加载。
 * Windows x86_64 JVM 加载这两个 ELF 会直接 `UnsatisfiedLinkError`，加多少
 * Android/dalvik 桩都救不回来 —— 所以提前给人话，别再让用户看到
 * `Init.context() 为 null` / `NoClassDefFoundError: DexNative`。
 *
 * 只认「有 wexguard_v*.so + classes.dex，且没有任何 x86/x86_64 .so」；
 * 将来若出现带 x86 库的版本，不拦，交给 JVM 正常尝试。
 */
export function isArmOnlyGuardJar(path: string): boolean {
  try {
    const z = readZip(readFileSync(path));
    if (!z.ok) return false;
    const names = z.entries.map((e) => e.name);
    const hasDex = names.some((n) => /^classes\d*\.dex$/i.test(n));
    const hasArmGuard = names.some((n) => /wexguard_v\d+\.so$/i.test(n));
    const hasX86 = names.some((n) => /x86(_64)?/i.test(n) && /\.so$/i.test(n));
    return hasDex && hasArmGuard && !hasX86;
  } catch {
    return false;
  }
}

/**
 * `#958` 查「已脱壳产物」表：`<cacheRoot>/guard-dex/packs.json`。
 *
 * 结构：`{ "<sha256(jar) 前 20 位>": "<payload jar 路径（绝对或相对 cacheRoot）>" }`
 * 缺省文件不存在 ⇒ 返回 undefined（行为与改造前一致，只是提示更具体）。
 */
function findGuardPayload(jarPath: string, cacheRoot: string): string | undefined {
  try {
    const file = join(cacheRoot, 'guard-dex', 'packs.json');
    if (!fs.existsSync(file)) return undefined;
    const map = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;
    const key = createHash('sha256').update(fs.readFileSync(jarPath)).digest('hex').slice(0, 20);
    const hit = map[key];
    if (!hit) return undefined;
    const abs = path.isAbsolute(hit) ? hit : join(cacheRoot, hit);
    return fs.existsSync(abs) ? abs : undefined;
  } catch {
    return undefined;
  }
}

/**
 * ext 规范化：对象 → JSON 字符串（见 prepare 里的注释）。
 * 导出供用例锁住这条事故：String(obj) 会得到 [object Object]。
 */
export function normalizeExtForSpider(ext: unknown): string {
  if (ext === undefined || ext === null) return '';
  if (typeof ext === 'object') return JSON.stringify(ext);
  return String(ext).trim();
}

/** `#964` 读 TTL 配置（`<data>/assets/config.json` 的 `ttlDays`）；坏文件 ⇒ 默认 7 天 */
function readTtlDays(cacheRoot: string): number {
  try {
    const f = join(cacheRoot, '..', 'assets', 'config.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { ttlDays?: unknown };
    const n = Number(j.ttlDays);
    return [3, 7, 30, 0].includes(n) ? n : DEFAULT_ASSET_TTL_DAYS;
  } catch {
    return DEFAULT_ASSET_TTL_DAYS;
  }
}

/**
 * `#966` **日志降噪**（用户 2026-12-05 反馈）：
 *  · `[cookie] 未注入` 原来每个源每次调用都打一次 ⇒ 同一个源只提示一次；
 *  · `[guard-dex] ARM 包命中已脱壳产物` 原来每次 prepare 都打 ⇒ 同一个 jar 只打一次；
 *  · JVM 启动时的 `-Xverify:none/-noverify deprecated` 属第三方 warning ⇒ 直接过滤（不改参数，
 *    因为 `-noverify` 是脱壳 jar 的必需项）。
 */
const cookieNoInjectLogged = new Set<string>();
const guardHitLogged = new Set<string>();
const JVM_NOISE = /-Xverify:none and -noverify were deprecated|Options .* were deprecated in JDK 13/i;

export function createTvboxJarRuntime(opts: JarRuntimeOptions): TvboxJarRuntime {
  const log = (m: string): void => opts.onLog?.(m);
  /**
   * `#964` 资产索引：`data/assets/manifest.json`。
   * TTL 读 `data/assets/config.json`（`{ttlDays:3|7|30|0}`），缺省 7 天；0 = 永久（不主动刷新）。
   */
  const assets =
    opts.assets ??
    new AssetStore({ root: join(opts.cacheRoot, '..'), defaultTtlMs: ttlDaysToMs(readTtlDays(opts.cacheRoot)) });
  const jars = createJarStore({ dir: join(opts.cacheRoot, 'jars'), assets });
  const dex = createDexTool({ assetsDir: join(opts.cacheRoot, 'dex2jar'), java: opts.java, onLog: log });
  /** `#941` 脱壳 guard dex → 可加载 jar；需要 `-noverify` */
  const guardDex = createGuardDexTool({
    assetsDir: join(opts.cacheRoot, 'dex2jar'),
    sourceDir: opts.sidecarAssets,
    ...(opts.java ? { java: opts.java } : {}),
    ...(opts.javac ? { javac: opts.javac } : {}),
    onLog: log,
  });
  const guardJars = new Set<string>();

  let libsPromise: Promise<string[]> | undefined;
  let stubsPromise: Promise<string> | undefined;
  /** 按 jar 分池：同一 jar 的多个源共享一个 JVM（LRU，最多 `MAX_POOLS` 个） */
  const pools = new Map<string, { sc: JvmSidecar; lastUsed: number }>();
  const MAX_POOLS = 3;
  let reused = 0;
  let created = 0;
  let lastJar: string | undefined;
  /** 最近一次 prepare 的站点类名（`proxy://` 找不到 ProxyOrigin 时兜底直调） */
  let lastClass: string | undefined;
  /** 当前源的 `ext`（spider 的 init 需要它当 API 地址/配置） */
  let currentExtend = '';
  /** `#903` 当前网盘 cookie（按平台），随每次调用下发 —— 见 prepare 里的说明 */
  let currentPanCookies: Record<string, string> = {};
  /** `#1016` 当前站点的 WebView cookie（`{ '*': cookie }`），随每次调用下发 */
  let currentWebCookies: Record<string, string> = {};
  /** `#941` 当前源在 ext.prefs 里填的配置（Emby/AList/WebDAV/DiyVod 只读 prefs） */
  let currentPrefs: { file: string; values: Record<string, PrefsValue> } | undefined;

  const libs = (): Promise<string[]> => {
    libsPromise ??= ensureLibs({ dir: join(opts.cacheRoot, 'libs'), onLog: log }).catch((e) => {
      libsPromise = undefined; // 失败允许重试
      throw e;
    });
    return libsPromise;
  };

  const stubs = (cp: string[]): Promise<string> => {
    stubsPromise ??= ensureStubJar({
      assetsDir: opts.sidecarAssets,
      cacheDir: join(opts.cacheRoot, 'stubs'),
      classpath: cp,
      ...(opts.javac ? { javac: opts.javac } : {}),
    }).catch((e) => {
      stubsPromise = undefined;
      throw e;
    });
    return stubsPromise;
  };

  const disposePool = (jarPath: string): void => {
    const hit = pools.get(jarPath);
    if (!hit) return;
    hit.sc.dispose();
    pools.delete(jarPath);
  };

  const ensureSidecar = async (jarPath: string, stubJar: string, libJars: string[]): Promise<JvmSidecar> => {
    const hit = pools.get(jarPath);
    if (hit && hit.sc.running) {
      hit.lastUsed = Date.now();
      reused += 1;
      lastJar = jarPath;
      return hit.sc;
    }
    if (hit) disposePool(jarPath); // 进程已死，重建

    // 超出上限时淘汰最久未用的（不动当前要用的这个）
    if (pools.size >= MAX_POOLS) {
      const victim = [...pools.entries()]
        .filter(([k]) => k !== jarPath)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (victim) disposePool(victim[0]);
    }

    const sc = createJvmSidecar({
      assetsDir: opts.sidecarAssets,
      cacheDir: join(opts.cacheRoot, 'runner'),
      ...(opts.java ? { java: opts.java } : {}),
      ...(opts.javac ? { javac: opts.javac } : {}),
      callTimeoutMs: 20_000,
      startTimeoutMs: 25_000,
      // `#941` 远程配置预热结果按 jar 隔离缓存：不同加固源各用自己的结论，避免串站
      warmCacheFile: (() => {
        const dir = join(opts.cacheRoot, 'warm');
        mkdirSync(dir, { recursive: true });
        const key = createHash('sha256').update(jarPath).digest('hex').slice(0, 16);
        return join(dir, `${key}.properties`);
      })(),
      ...(guardJars.has(jarPath) ? { jvmArgs: ['-noverify'] } : {}),
      onStderr: (line) => {
        if (JVM_NOISE.test(line)) return; // `#966` 过滤 JDK13+ 的 derpecated 噪声
        log(`[jvm] ${line}`);
      },
    });
    sc.addJars(jarPath, stubJar, ...libJars);
    await sc.start();
    pools.set(jarPath, { sc, lastUsed: Date.now() });
    created += 1;
    lastJar = jarPath;
    log(`[jvm] 新建进程（池内 ${pools.size}/${MAX_POOLS}）${jarPath}`);
    return sc;
  };

  return {
    currentJar: () => lastJar,
    stats: () => ({ pools: pools.size, reused, created, jars: [...pools.keys()] }),

    async prepare(site) {
      /**
       * ★ `ext` 在配置里**常是 JSON 对象**（花卷 `{"site":"…"}`、多站 `{"site":[…]}`）。
       * 直接 `String(obj)` 会得到 `"[object Object]"` —— spider 的 init 解析失败后
       * 站点列表为空，表现为 **home 有分类但 categoryContent 全空**
       * （苹果/橘子/大鹅实测）。必须先序列化。
       */
      const rawExt = (site as { ext?: unknown }).ext;
      let extVal: unknown = normalizeExtForSpider(rawExt);
      /**
       * `#1019` **`ext` 是 http URL 的源要把配置内联**：`csp_Bili` 这类 spider 不自己抓 URL，
       * 只 `JSON.parse(ext)` —— URL 形态下 classes 为空 ⇒ home 有分类、category 永远 0 条。
       * 抓到的是「像配置的 JSON」才替换，抓不到就保持原样（详见 tvbox-ext-remote 头注）。
       */
      const inlined = await inlineRemoteExt(extVal, { dir: join(opts.cacheRoot, 'ext'), onLog: log });
      if (inlined !== undefined) extVal = inlined;
      // `#893`/`#896` 注入网盘 cookie：站点/全局那一条 + 扫码登录得到的按平台 cookie
      const ck = opts.cookies?.() ?? { global: '', bySite: {}, byPan: {} };
      const siteCookie = cookieForSite(ck, { key: (site as { key?: string }).key ?? '', name: (site as { name?: string }).name ?? '' });
      const panCookies = ck.byPan ?? {};
      /**
       * `#1016` **WebView Cookie 桥**：`ext` 是 http URL 的源（B 站等）改不了 ext，
       * 但 spider 是走 `CookieManager.getInstance().getCookie(url)` 取登录态的。
       * 这里把用户为该源配置的 cookie 原样下发（`*` = 该源所有请求），侧车按主机匹配。
       */
      currentWebCookies = siteCookie ? { '*': siteCookie } : {};
      if (siteCookie || Object.keys(panCookies).length) {
        const r = injectCookieIntoExt(extVal, siteCookie, panCookies);
        if (r.injected) {
          extVal = r.ext;
          log(`[cookie] 站点「${(site as { name?: string }).name ?? ''}」已注入字段：${r.fields.join(', ')}`);
        } else if (r.note) {
          const who = `${(site as { key?: string }).key ?? ''}|${(site as { name?: string }).name ?? ''}`;
          if (!cookieNoInjectLogged.has(who)) {
            cookieNoInjectLogged.add(who);
            log(`[cookie] 站点「${(site as { name?: string }).name ?? ''}」未注入：${r.note}`);
          }
        }
      }
      currentExtend = String(extVal ?? '').trim();
      /**
       * `#941` `ext.prefs` 配置注入：Emby/AList/WebDAV/DiyVod 只读 Android
       * SharedPreferences（`NewWexFnw_preferences`），不认 ext。这里把用户在源设置里
       * 填的 prefs 取出来，随每次调用下发，由侧车在 `Class.forName` 之前播种。
       */
      currentPrefs = extractPrefs(extVal) ?? undefined;
      /**
       * `#903` 网盘 cookie 还有**文件形态**：spider 从
       * `<外部存储>/TVBox/quark_cookie.txt`（UC/百度同理）读登录态 —— 这是 App 端
       * `CookieLoginDialog` 扫码后的落盘位置（反编译静态表核实）。
       * 只塞 ext 对这类 spider 无效，所以每次调用都把当前配置带过去（侧车按内容去重落盘）。
       */
      currentPanCookies = Object.fromEntries(
        Object.entries(panCookies).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => [k, String(v).trim()]),
      );
      const jarRef = String(site.jar ?? '').trim();
      if (!jarRef) throw new Error('该源没有 jar 字段');
      let className = classNameOf(String(site.api ?? ''));
      if (!className) throw new Error('该源没有可用的类名（api 为空）');

      // 编译适配层需要 JDK（不是 JRE）。先探测，缺了就给人话而不是 `spawnSync javac ENOENT`
      const jdk = probeJdk({ ...(opts.java ? { java: opts.java } : {}), ...(opts.javac ? { javac: opts.javac } : {}) });
      if (!jdk.ok) throw new Error(jdk.reason ?? 'JDK 不可用');

      const got = await jars.ensure(jarRef);
      // `#941` ARM 加固壳：先拦，避免 dex2jar/JVM 把真正的「不能加载」埋成 NPE
      /**
       * `#958` **ARM 加固包先查「已脱壳产物」再用，实在没有再报错**。
       *
       * 背景：wexguard 的真逻辑在 `assets/wexshinidie.guard`，由 ARM `.so` 解密 —— PC 上没有 ARM 运行时，
       * 运行时**不可能**自己解（`#941` 是一次性用 JNI 仿真离线解的）。但那一份解出来的 payload
       * （`classes.dex` + `assets/libwex_v*.so`）**包含整个包的所有类**，一份就能覆盖该配置的所有站点。
       *
       * 所以这里加一条「查表」：`data/tvbox-assets/dex2jar/guard-dex/packs.json` 里按
       * **jar 的 sha256(前 20 位)** 登记 payload 路径；命中就走既有 guard-dex 修复链路并映射真实类名，
       * 未命中才回落到原来的「ARM 不支持」提示（提示里带上怎么补产物）。
       */
      if (isArmOnlyGuardJar(got.path)) {
        const payload = findGuardPayload(got.path, opts.cacheRoot);
        if (!payload) {
          throw new Error(
            '该配置的 spider 是 ARM 加固包（wexguard：classes.dex + 仅 ARM32/ARM64 .so），本机为 x86_64，无法加载。'
            + '若该包已有脱壳产物，可放入 data/tvbox-assets/dex2jar/guard-dex/payloads/ 并在 packs.json 里按 jar 哈希登记，'
            + '重启后即可使用；否则请改用纯 Java spider 的配置，或在 Android 端使用',
          );
        }
        if (!guardHitLogged.has(payload)) {
          guardHitLogged.add(payload);
          log(`[guard-dex] ARM 包命中已脱壳产物：${payload}`);
        }
        // `#964` 登记为 guard 资产：统计可见，清理时**永不自动淘汰**（重下成本高/可能下不到）
        try {
          assets.put(`guard:${payload}`, {
            kind: 'guard',
            path: assets.relative(payload),
            size: fs.statSync(payload).size,
            fetchedAt: Date.now(),
            state: 'ok',
          });
        } catch {
          /* 登记失败不影响运行 */
        }
        /**
         * 产物有两种形态，必须分开处理（实测：`#941` 的缓存目录里 `classes.jar` 已经是
         * dex2jar 转好的 JVM jar，**包内没有 `classes.dex`** ⇒ 再走 `guardDex.prepare` 会报
         * 「脱壳 jar 里没有 classes.dex」）：
         *  · 含 `classes.dex` ⇒ 走 guard-dex 修复（补构造器 / 修 new-instance 类型）；
         *  · 已是 JVM jar ⇒ 直接用。
         */
        const armJar = isDexJar(payload) ? await guardDex.prepare(payload) : payload;
        guardJars.add(armJar);
        className = guardRealClassOf(String(site.api ?? ''));
        log(`[guard-dex] 已脱壳 guard 直连：${className}`);
        const libJars0 = await libs();
        const stubJar0 = await stubs(libJars0);
        await ensureSidecar(armJar, stubJar0, libJars0);
        lastClass = className;
        return { jarPath: armJar, className };
      }
      /**
       * `#941` 已脱壳的明文 payload（classes.dex + assets/libwex_v*.so）：
       * 走 guard-dex 修复链路（补构造器 → 修 new-instance 类型 → 保留 Gson 注解默认值），
       * 并把 `csp_XxxGuard` 映射到明文 dex 里的真实类 `Xxx`。
       */
      const isGuard = isDecryptedGuardJar(got.path);
      let jarPath: string;
      if (isGuard) {
        jarPath = await guardDex.prepare(got.path);
        guardJars.add(jarPath);
        className = guardRealClassOf(String(site.api ?? ''));
        log(`[guard-dex] 已脱壳 guard 直连：${className}`);
      } else {
        // 普通 JVM jar 不需要转换（语料里 25 个都是 DEX，但用户可能导入真正的 jar）
        jarPath = isDexJar(got.path) ? await dex.convert(got.path) : got.path;
      }
      const libJars = await libs();
      const stubJar = await stubs(libJars);
      await ensureSidecar(jarPath, stubJar, libJars);
      lastClass = className;
      return { jarPath, className };
    },

    async call(className, method, args) {
      const sc = lastJar ? pools.get(lastJar)?.sc : undefined;
      if (!sc || !sc.running) throw new Error('JVM 侧车未启动（请先调用 prepare）');
      const r = await sc.call({
        className,
        method,
        args,
        extend: currentExtend,
        ...(Object.keys(currentPanCookies).length ? { panCookies: currentPanCookies } : {}),
        ...(Object.keys(currentWebCookies).length ? { webCookies: currentWebCookies } : {}),
        ...(currentPrefs ? { prefs: currentPrefs.values, prefsFile: currentPrefs.file } : {}),
      });
      if (!r.ok) throw new Error(r.data || `${method} 调用失败`);
      return r.data;
    },

    async proxy(params) {
      const sc = lastJar ? pools.get(lastJar)?.sc : undefined;
      if (!sc || !sc.running) throw new Error('JVM 侧车未启动（请先调用 prepare）');
      // 与 TVBox 一致：优先 `ProxyOrigin.proxy(Map)`（按 do 分发），其次站点类自身 proxy
      const classes = ['com.github.catvod.spider.ProxyOrigin', lastClass].filter(
        (v, i, a): v is string => !!v && a.indexOf(v) === i,
      );
      let lastErr = 'proxy 调用失败';
      for (const className of classes) {
        const r = await sc.call({
          className,
          method: 'proxy',
          args: [params],
          extend: currentExtend,
          ...(Object.keys(currentPanCookies).length ? { panCookies: currentPanCookies } : {}),
          ...(Object.keys(currentWebCookies).length ? { webCookies: currentWebCookies } : {}),
          ...(currentPrefs ? { prefs: currentPrefs.values, prefsFile: currentPrefs.file } : {}),
        });
        if (!r.ok) {
          lastErr = r.data || lastErr;
          continue;
        }
        if (!r.data) {
          lastErr = `${className}.proxy 返回空`;
          continue;
        }
        try {
          const j = JSON.parse(r.data) as {
            status?: unknown;
            mime?: unknown;
            headers?: unknown;
            body?: unknown;
          };
          const headers: Record<string, string> = {};
          if (j.headers && typeof j.headers === 'object') {
            for (const [k, v] of Object.entries(j.headers as Record<string, unknown>)) headers[k] = String(v);
          }
          return {
            status: Number(j.status) || 200,
            mime: String(j.mime ?? 'application/octet-stream'),
            ...(Object.keys(headers).length ? { headers } : {}),
            body: Buffer.from(String(j.body ?? ''), 'base64'),
          };
        } catch {
          lastErr = `${className}.proxy 返回无法解析：${String(r.data).slice(0, 120)}`;
        }
      }
      throw new Error(lastErr);
    },

    dispose() {
      for (const jarPath of [...pools.keys()]) disposePool(jarPath);
      lastJar = undefined;
      lastClass = undefined;
    },
  };
}
