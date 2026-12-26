/**
 * 服务端**依赖装配层**（R5 Task 2）：`app.ts` 只留 `createApp()` 与生命周期，构造/连接搬到这里。
 *
 * ## 为什么要有这一层
 * 拆分前这一整段（约 150 行）埋在 `createApp()` 里，与 3,000 行路由注册、引擎桥接、业务闭包
 * 交错在一起 —— 读代码时看不出「哪些是资源、哪些是行为」，加一个存储也没法一眼确认
 * 「它该在谁之前构造」。现在按**构造先后**整段搬出来，`app.ts` 里只剩一行解构。
 *
 * ## 边界（本轮到哪为止，以及为什么）
 * 本层只收「**给定一个数据目录就能独立构造**」的资源：
 *  · 落盘型存储：订阅地址簿 / TVBox 台账与资产 / 直播与 EPG / 六类缓存 / 音频缓存与任务历史 /
 *    blob / 用户数据存储槽 / 站点定制 / TTS 引擎配置；
 *  · 进程级设施：远程浏览器回传目录、登录窗 profile 根、日志卸载、卡死看门狗、GC 探针；
 *  · 由上面这些派生出来的渲染器（`createLayeredRenderer`）。
 *
 * **仍然留在 `app.ts` 的三类**（本轮不动，理由写在各自的调用点）：
 *  ① `EngineHub` 与四个引擎的构造 —— 它的依赖是 `app.ts` 里的闭包（过盾重放 / 验证码 / webView），
 *    搬走等于把半个 `app.ts` 一起搬；
 *  ② 源库（`SourceDb` + 旧数据迁移 + `SourceDbLayer`）—— 迁移要在「源库为空」时扫旧目录并喊话，
 *    与 `hub` 的装载日志顺序强相关（改了会动用户可见的启动日志）；
 *  ③ 路由簇注册 —— **注册顺序 = `printRoutes` 契约**，调用点必须留在原行位置。
 *
 * ## 纪律：构造顺序 = 拆分前逐行顺序
 * 这里的语句顺序就是原 `app.ts` 的顺序，**不许为了好看重排**：`setRemoteDataDir` 必须在
 * `openUserStore` 之前（用户库目录要先定下来）、日志卸载必须早于一切中文日志、看门狗必须在
 * 日志卸载之后（它自己也要打日志）。改顺序请单独提交并说明。
 */
import fs from 'node:fs';
import path from 'node:path';

import { createSourceSubsStore } from './source-subscriptions';
import { createTvboxSubsStore } from './tvbox-subscriptions';
import { createTvboxActiveStore } from './tvbox-active';
import { createTvboxAssetsStore } from './tvbox-assets';
import { createTvboxPackageStore } from './tvbox-package';
import { createLiveStore } from './live-store';
import { createEpgService } from './live-epg';
import { createEpgSourcesStore } from './epg-sources';
import { createCacheStore } from './cache-store';
import { createAudioCache } from './audio-cache';
import { createAudioJobHistory } from './audio-job-history';
import { createSiteCustomizeStore } from './site-customize-store';
import { createTtsStore } from './tts-store';
import { createLayeredRenderer } from './renderer';
import { createUserStoreSlot } from './user-store-slot';
import { setRemoteDataDir } from './remote-browser';
import { setBrowserProfileRoot, setBrowserContextMode } from './browser-session';
import { installOffloadedLogSink } from './log-sink';
import { startStallWatch } from './stall-watch';
import { createBlobStore, installGcProbe, openUserStore } from '@yuedu/core';

export interface ServerDepsOptions {
  /** 运行期数据目录（`YUEDU_DATA_DIR` 或 `<repo>/data`）—— 由 `app.ts` 解析后传进来 */
  dataDir: string;
  /**
   * 桌面端 WebView 桥端口（**可变**：`/api/system/render-bridge` 运行期注册后会改）。
   * 用 getter 传进来，渲染器每次取端口都读到最新值 —— 与拆分前「闭包直接读外部 `let`」等价。
   */
  renderBridgePort: () => number;
}

/** 本层装配出来的资源（类型一律从构造函数推导，避免两处漂移） */
export interface ServerDeps {
  sourceSubsStore: ReturnType<typeof createSourceSubsStore>;
  tvboxSubsStore: ReturnType<typeof createTvboxSubsStore>;
  tvboxActiveStore: ReturnType<typeof createTvboxActiveStore>;
  /** `#918` TVBox 本地包根：默认 `<dataDir>/TVBox`，可用 `YUEDU_TVBOX_ROOT` 覆盖 */
  tvboxLocalRoot: string;
  liveStore: ReturnType<typeof createLiveStore>;
  liveEpg: ReturnType<typeof createEpgService>;
  epgSourcesStore: ReturnType<typeof createEpgSourcesStore>;
  tvboxAssets: ReturnType<typeof createTvboxAssetsStore>;
  tvboxPackages: ReturnType<typeof createTvboxPackageStore>;
  /** `#1087` 在线 JS 蜘蛛的内容寻址缓存目录 */
  spidersDir: string;
  cacheStore: ReturnType<typeof createCacheStore>;
  audioCache: ReturnType<typeof createAudioCache>;
  audioJobHistory: ReturnType<typeof createAudioJobHistory>;
  /** `#515` 服务端设置（目前只有 `context` 一项）：读写与文件路径 */
  browserCfg: {
    file: string;
    read: () => { context?: boolean };
    write: (patch: { context?: boolean }) => void;
  };
  blobStore: ReturnType<typeof createBlobStore>;
  /** 异步打开中的用户数据存储（写端点 `await` 它；打不开只降级，不让服务起不来） */
  userStoreReady: ReturnType<typeof openUserStore>;
  userStoreSlot: ReturnType<typeof createUserStoreSlot>;
  siteCustomizeStore: ReturnType<typeof createSiteCustomizeStore>;
  ttsStore: ReturnType<typeof createTtsStore>;
  webRenderer: ReturnType<typeof createLayeredRenderer>;
}

/**
 * 构造全部「给一个数据目录就能独立起来」的资源。
 *
 * ⚠️ **有副作用**（与拆分前一致）：会建目录、装日志卸载/看门狗、后台初始化缓存与用户库。
 * 调用方只应调用一次（`createApp()` 顶部）。
 */
export function createDeps(opts: ServerDepsOptions): ServerDeps {
  const { dataDir, renderBridgePort } = opts;

  // 远程浏览器下载回传目录（与 yuedu.db 同级）
  setRemoteDataDir(dataDir);
  /** `B21` 源订阅地址簿（独立 JSON；内容不缓存） */
  const sourceSubsStore = createSourceSubsStore(dataDir);
  /** `#918` TVBox 订阅链接地址簿（独立 JSON；允许 clan:// / file:// 本地包地址） */
  const tvboxSubsStore = createTvboxSubsStore(dataDir);
  /** `#919` 当前启用仓库台账（独立 JSON；切换时按它精确清理上一仓的源） */
  const tvboxActiveStore = createTvboxActiveStore(dataDir);
  /** `#918` TVBox 本地包根：默认 `<DATA_DIR>/TVBox`，可用 YUEDU_TVBOX_ROOT 覆盖 */
  const tvboxLocalRoot = process.env.YUEDU_TVBOX_ROOT ?? path.join(dataDir, 'TVBox');
  /** `#914` 直播源（TVBox 配置 `lives` 段导入后的落盘位置，独立 JSON） */
  const liveStore = createLiveStore(dataDir);
  /** `#914` EPG：按「源 + 地址」缓存解析后的 XMLTV（30 分钟），坏地址短期负缓存 */
  const liveEpg = createEpgService();
  /** `#921` 用户自定义 EPG 地址簿（同一时刻只启用一条；不预置任何地址） */
  const epgSourcesStore = createEpgSourcesStore(dataDir);
  // `#891` B2：TVBox 本地资产（用户导入的 .py/.js 蜘蛛文件）
  const tvboxAssets = createTvboxAssetsStore(dataDir);
  const tvboxPackages = createTvboxPackageStore(dataDir);
  /** `#1087` 在线 JS 蜘蛛的内容寻址缓存（`<sha256>.js`，源的 raw 里只记 hash 不记绝对路径） */
  const spidersDir = path.join(dataDir, 'spiders');
  // 登录窗口的浏览器 profile 根目录（每个源一个持久子目录：关窗/重启服务都不丢登录态）
  setBrowserProfileRoot(path.join(dataDir, 'browser-profiles'));
  /**
   * `#816` B5 **六类缓存的分区记账**：服务端四类（封面/漫画/图片/本地书）落盘在
   * `DATA_DIR/cache/<类>/`，配额在 `DATA_DIR/cache-config.json`（设置页有入口）。
   * 浏览器两类（目录/正文）的权威数据在 IndexedDB，本模块只提供配额配置。
   * 启动放后台初始化（第一个请求会 await，不阻塞端口监听）。
   */
  const cacheStore = createCacheStore({
    dir: path.join(dataDir, 'cache'),
    configFile: path.join(dataDir, 'cache-config.json'),
  });
  void cacheStore.init().catch(() => {});

  /**
   * **音频缓存**（P1）：独立根目录 `DATA_DIR/audio-cache/`，与六类缓存互不相干。
   * 文件存在即已缓存；`index.json` 只做映射与统计。配额默认 2GB，超限只淘汰 `stream`。
   */
  const audioCache = createAudioCache({ dir: path.join(dataDir, 'audio-cache') });
  void audioCache.init().catch(() => {});
  /**
   * **音频任务历史**（B2 方案 2）：只落 `error` / `cancelled`，独立文件，不写源库。
   * 构造时同步读盘并做一次清理（7 天 / 200 条），所以重启后立刻可查。
   */
  const audioJobHistory = createAudioJobHistory({ file: path.join(dataDir, 'audio-job-history.json') });

  /**
   * `#515` **服务端设置**（目前只有一项）：渲染是否共享宿主浏览器。
   *
   * 为什么不用环境变量：设置页要能直接开关、且重启后保持 ⇒ 必须落盘 + 运行时生效。
   * 文件独立（`data/browser-config.json`），不污染引擎 kv（`data/kv.json` 是源变量）。
   */
  const browserCfgFile = path.join(dataDir, 'browser-config.json');
  function readBrowserCfg(): { context?: boolean } {
    try {
      return JSON.parse(fs.readFileSync(browserCfgFile, 'utf-8')) as { context?: boolean };
    } catch {
      return {};
    }
  }
  function writeBrowserCfg(patch: { context?: boolean }): void {
    const next = { ...readBrowserCfg(), ...patch };
    fs.mkdirSync(path.dirname(browserCfgFile), { recursive: true });
    fs.writeFileSync(browserCfgFile, JSON.stringify(next, null, 2));
  }
  {
    const cfg0 = readBrowserCfg();
    // 只在配置里有明确布尔值时才覆盖环境变量（否则让 env 决定）
    if (typeof cfg0.context === 'boolean') setBrowserContextMode(cfg0.context);
  }
  /**
   * `#460` 起卡死看门狗：主线程停摆（同步阻塞）⇒ **cmd 窗口会直接打出 `[stall] stall ms=…`**，
   * 同时追写 `DATA_DIR/stall-report.log`（带「卡死前在飞的源与动作」）。
   * 关掉：`YUEDU_STALL_WATCH=0`。
   */
  /**
   * `#476` **先装日志卸载，再装看门狗**：服务跑在可见 cmd 窗口（stdout=TTY）时，
   * 主线程直写 conhost 会随日志刷屏/QuickEdit 拖选阻塞数秒到 71 秒（stall 报告实证）。
   * 卸载后控制台写在专用 worker 线程，全量日志异步落 `DATA_DIR/server.log`。
   * 非 TTY（electron/管道）自动 no-op。关闭：`YUEDU_LOG_SINK=0`。
   */
  installOffloadedLogSink({ file: path.join(dataDir, 'server.log') });
  startStallWatch({ reportFile: path.join(dataDir, 'stall-report.log') });
  /**
   * `#771` 冻结定向探针（**默认关**）：`YUEDU_FREEZE_PROBE=1` 时在可疑同步边界打标记，
   * 由上面这块 SAB 交给看门狗在 `[stall]`/`recover` 行输出 `freeze=`；同时装 GC 观测。
   * 关着时这里只有一次 `PerformanceObserver` 的短路判断，开销可忽略。
   */
  installGcProbe();

  // ---------------------------------------------------------------------------
  // 用户数据存储（Phase 1.2）：结构化 → SQLite（DATA_DIR/yuedu.db）；二进制 → 文件 blob
  // ---------------------------------------------------------------------------
  // 为什么异步打开：`openUserStore` 要动态探测 `node:sqlite`（缺了就回落 JSON 实现），
  // 探测是异步的；用 promise 持有结果，需要写数据的端点 await 它即可，不必让整个启动阻塞。
  // 打不开也不能让服务起不来 —— 书架/进度坏了是"功能降级"，服务整个挂掉是"不可用"。
  const blobStore = createBlobStore(dataDir);
  const userStoreReady = openUserStore({ dir: dataDir, maintenance: true });
  /**
   * 已打开的 store 落位槽（退出时同步关库并 checkpoint 用；见 `app.ts` 的 `dispose()`）。
   * 用槽而不是裸 ref：open 是异步的，**落位前就 dispose** 时裸 ref 还是 null ⇒ 什么都不关，
   * 句柄泄漏到进程结束（Windows 上临时库目录 EBUSY）。竞态与单测见 `user-store-slot.ts`。
   */
  const userStoreSlot = createUserStoreSlot();
  userStoreReady
    .then((r) => {
      userStoreSlot.attach(r.store);
      console.log(
        `[yuedu] 用户数据存储：${r.store.kind}（${dataDir}）` +
          (r.degraded ? ` ⚠️ 已降级：${r.reason ?? ''}` : ''),
      );
    })
    .catch((e: unknown) => {
      console.error('[yuedu] 用户数据存储打开失败（书架/进度将不可用）：', e);
    });

  // ---------------------------------------------------------------------------
  // 渲染层（`#568` 站点定制的唯一注入点）
  // ---------------------------------------------------------------------------
  /**
   * `#568` P3 站点定制（per-site CSS/JS · 阅读模式开关）的**本地配置存储**。
   * 独立文件（见 `site-customize-store.ts` 头注）；渲染器与阅读壳读同一份。
   */
  const siteCustomizeStore = createSiteCustomizeStore(path.join(dataDir, 'site-customize.json'));
  /**
   * `#820` **HTTP TTS 引擎配置**（默认关：文件不存在 = 一条引擎都没有）。
   * 独立文件而非用户快照：引擎头里可能有 API Key，备份 ZIP 不能带走（见 `tts-store.ts` 头注）。
   */
  const ttsStore = createTtsStore(path.join(dataDir, 'tts-engines.json'));
  const webRenderer = createLayeredRenderer({
    bridgePort: renderBridgePort,
    // `#568` 渲染输出按站点补注入（唯一注入点在 renderer.ts 的 withCustomize）
    customizeFor: (url) => siteCustomizeStore.match(url),
  });
  console.log(`[yuedu] 渲染层：${webRenderer.layer()}`);

  return {
    sourceSubsStore,
    tvboxSubsStore,
    tvboxActiveStore,
    tvboxLocalRoot,
    liveStore,
    liveEpg,
    epgSourcesStore,
    tvboxAssets,
    tvboxPackages,
    spidersDir,
    cacheStore,
    audioCache,
    audioJobHistory,
    browserCfg: { file: browserCfgFile, read: readBrowserCfg, write: writeBrowserCfg },
    blobStore,
    userStoreReady,
    userStoreSlot,
    siteCustomizeStore,
    ttsStore,
    webRenderer,
  };
}
