/**
 * @yuedu/server —— **装配层**（Fastify 实例 + 路由 + 各存储/信号闸的构造）
 *
 * 为什么要从 `index.ts` 拆出来（批3「服务端可测化」）：
 *  · 旧 `index.ts` 是「模块顶层构造 + 末尾 `app.listen`」的单体入口 —— `import` 它就会真的开始听端口，
 *    所以任何针对路由的测试都只能「读源码做文本断言」（仓内曾有 7 个这样的测试）；
 *  · 现在这里只提供 `createApp()`：**纯装配、不监听端口、不装进程级信号**，
 *    测试可以拿到 Fastify 实例走 `app.inject()`；
 *  · `index.ts` 只剩启动（listen / PID / 信号 / 崩溃处理），行为与拆分前逐行一致。
 *
 * ★ 纪律：这里的路由/判据是**原样搬移**（不是改写）。要改行为请单独提交并说明。
 */
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { domainToUnicode, fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { EngineHub, createVaultStore, sealJsonFile, openJsonFile } from '@yuedu/facade';
import { createDoctorPatrol, type PatrolCollectRow } from './doctor-patrol'; // #552 离线巡检（调度/落盘/播报出口）
// `#756` C：交互优先级闸（前台在飞计数 + 图片解密让路 + `/api/diag.priority` 计数）
import { createForegroundGate } from './foreground-gate';
// `#746` B1：源体检 / 批量校验搬到独立子进程（默认由 `YUEDU_BATCH_PROCESS` 控制，`=0` 回落同进程）
// `#753` B2：登录求值 / Cookie 写 / 源变更失效钩子（`YUEDU_B2_PROCESS=1` 才启用，默认关）
import { createBatchRunner, batchProcessEnabled, b2ProcessEnabled, type BatchRunner } from './batch-runner';
// `D5` 导入分片执行 + 失败聚合（纯逻辑在 import-job.ts，便于单测）
// `B21` 远程书源订阅：地址簿（只记 URL；内容更新永远走「导入源」的强制预览）
import { createSourceSubsStore } from './source-subscriptions';
// `#918`/`#937` TVBox 订阅链接地址簿（独立文件，允许 clan:// / file:// 本地包地址）
import { createTvboxSubsStore } from './tvbox-subscriptions';
import { FIXTURE_HTML, FIXTURE_RULE, reviewDetailOf, reviewDetailUrlOf, reviewSummaryOf, runFixture } from './review';
import { closeAllSessions, setRemoteDataDir } from './remote-browser';

// `#919` 当前启用仓库台账：切换仓库时只清理上一仓导入且未被用户改过的源
import { createTvboxActiveStore } from './tvbox-active';
import { createTvboxAssetsStore } from './tvbox-assets';
import { createCatvodModuleLoader } from './tvbox-catvod-modules';
import { createTvboxJarRuntime } from './tvbox-jar-runtime';
import { createTvboxPyRuntime } from './tvbox-py-runtime';
import { resolvePySidecarAssets, resolveSidecarAssets } from './sidecar-assets-path';
import { buildParseUrl, loadTvboxParse } from './tvbox-parse';
import { loadTvboxCookies } from './tvbox-cookies';
import { cleanupPanWorkspaces } from './tvbox-pan-cleanup';
import { findRepoRoot } from './repo-root';
import { BROWSER_UA, describeFetchError, explainNonConfig, extractConfigUrls, importUa, looksLikeHtml } from './import-fetch';
import { createTvboxPackageStore } from './tvbox-package';
// `#1087` 在线 JS 蜘蛛：导入期下载规则并注入 `_ruleText`（只 http(s)、≤2MB、不自动随远端更新）
import { pruneSpiderCache } from './tvbox-online-js';
// `#816` B5：六类缓存的分区记账 / 配额 / LRU 驱逐（服务端四类落盘，浏览器两类由设置页本地统计）
import { createCacheStore } from './cache-store';
// **音频缓存**（对齐上游 `AudioCacheManager`）：独立根目录 + 文件存在即权威 + 后台整章落盘
import { createAudioCache } from './audio-cache';
// **音频任务历史**（只落失败/取消）：重启后仍能查到失败原因；7 天 / 最近 200 条
import { createAudioJobHistory } from './audio-job-history';
// `#558` 巡检间隔可配（24h/3天/7天/30天，默认 7 天）
import { patrolHours, setPatrolHours, PATROL_HOUR_OPTIONS, PATROL_DEFAULT_HOURS } from './doctor-patrol';
import { LegadoEngine } from '@yuedu/engine-legado';
import { classifyLoginUrl } from '@yuedu/engine-legado';
import { sourceStorageKeys } from '@yuedu/engine-legado';
/** `#1080` 段评补丁判定（与引擎同一份实现，避免路由/引擎两套判据漂移） */
import { hasReviewPatch } from '@yuedu/engine-legado';
import { MacCmsEngine } from '@yuedu/engine-maccms';
import { RssEngine } from '@yuedu/engine-rss';
import {
  TvBoxEngine,
  detectRepoScope,
  mergeRepoConfigs,
  expandRepoTree,
  absolutizeSite,
  unwrapConfigShell,
} from '@yuedu/engine-tvbox';
// 取图/媒体代理必须走**同一份网络护栏**（见 proxyHttp）——此前用裸 fetch，一页 60 张封面
// 就是 60 个无上限的上游请求（用户实测过「同局域网其它设备卡死」的自伤形态）。
import {
  createHttpClient,
  normalizeLocalBookOriginName,
  // `#558` 试跑物料取页链（详情←发现/搜索、目录←详情、正文←目录）+ 物料格式化
  // `#1028` RSS 列表/文章物料的形态判定（与「格式化」同一份判据）
  // `#651` 源库存储（SQLite）
  SourceDb,
  // `B6` 质量分排序/_dead 跳过判定
  isSourceHealthDeadActive,
  // `#943` 网盘 CDN 直链识别（缺 Cookie 会 412，必须服务端代取）
  // `#1050` 源身份（= bookSourceUrl / sourceUrl / apiUrl，唯一判据在 core）
  sourceIdentityOf,
} from '@yuedu/core';
import type { SiteCustomize, UnifiedDetail, SourceHealth } from '@yuedu/core';
import { AssetStore, DEFAULT_ASSET_TTL_DAYS, ttlDaysToMs, ASSET_TTL_DAYS } from '@yuedu/core';
import { DemoEngine } from './demo-engine';
// `#453`（D13 = A+B）：常驻浏览器会话（按 `src:<sourceId>` 隔离，登录窗与内容页渲染共用同一实例）
import {
  closeBlankTabs,
  getSession,
  acquire as acquireSession,
  moveWindowOffscreen,
  readCookiesViaCdp,
  touchSession,
  render as renderWithSession,
  sessionKeyOf,
  setBrowserProfileRoot,
  setBrowserContextMode,
  renderHtmlScript,
} from './browser-session';
// `#482` Web 端内嵌验证窗（服务端半边：screencast 帧 + 输入回灌 + 清关判据）
import {
  openVerification,
  setVerifyCookieSink,
  setVerifyUaSink,
} from './verification';
// `#727` java.getVerificationCode：人工输入验证码 + Cookie 回收（桌面端内置窗口）
import {
  requestVerificationCode,
  setVerificationCodeSink,
} from './verification-code';
import { createLayeredRenderer } from './renderer';
// `#731` 导航 URL 的**唯一清洗入口**（复合键 `sourceKey|`url`` → 纯 URL；非法直接抛）
import { normalizeNavUrl } from './nav-url';
// `#568` P3 站点定制：本地配置存储（per-site CSS/JS · 阅读模式开关）
import { createSiteCustomizeStore } from './site-customize-store';
// `#914` 直播源存储 + m3u/txt 频道清单解析（TVBox 配置的 `lives` 段）
import { createLiveStore } from './live-store';
import { registerLiveRoutes } from './routes/live';
import { registerTvboxAssetRoutes } from './routes/tvbox/assets';
import { registerTvboxCookieRoutes, registerTvboxPanCleanupRoutes, registerTvboxPanLoginRoutes } from './routes/tvbox/cookies';
import { registerTvboxJarProxyRoutes } from './routes/tvbox/jar-proxy';
import { registerTvboxParseRoutes } from './routes/tvbox/parse';
import { registerTvboxActivatePreviewRoutes, registerTvboxActivateRoutes, registerTvboxSubscriptionRoutes } from './routes/tvbox/subscriptions';
import { createRemoteBrowserRoutes } from './routes/browser/remote-browser';
import { createVerifyRoutes } from './routes/browser/verify';
import { createShareRoutes } from './routes/storage/share';
import { createWebdavRoutes } from './routes/storage/webdav';
import { createBackupRoutes } from './routes/storage/backup';
import { createRunRoutes } from './routes/run';
import { createLoginRoutes } from './routes/login';
import { createAudioOffline } from './routes/audio/offline';
import { registerAudioJobRoutes } from './routes/audio/jobs';
import { registerAudioCacheAdminRoutes, registerAudioCacheRoutes } from './routes/audio/stats';
import { registerProxyGetRoutes } from './routes/proxy/get';
import { registerProxyPostRoutes } from './routes/proxy/post';
import { registerDoctorRoutes } from './routes/doctor';
import { registerAssetRoutes } from './routes/system/assets';
import { registerBrowserCacheRoutes } from './routes/system/browser-cache';
import { registerDiagRoutes } from './routes/system/diag';
import { registerOpsRoutes } from './routes/system/ops';
import { registerShelfRoutes } from './routes/system/shelf';
import { createUserDataRoutes } from './routes/user-data';
import { registerSourceEditRoutes, registerSourceListRoutes, registerSourceOrderRoutes, registerSourceRemoveRoutes, registerSourceRuleRoutes, registerSourceVariableRoutes } from './routes/sources/crud';
import { registerSourceExportRoute, registerSourceShareRoutes } from './routes/sources/export';
import { registerSourceHealthRoutes } from './routes/sources/health';
import { registerSourceImportRoutes } from './routes/sources/import';
import { parseLivePlaylist } from './live-playlist';
// `#914`/`#921` EPG 节目单：XMLTV（含 .gz）抓取/解析/匹配；只认用户自定义源，无内置兜底
import { createEpgService } from './live-epg';
// `#921` 自定义 EPG 源地址簿（增删改复制 + 单选启用）
import { createEpgSourcesStore } from './epg-sources';
// `#820` B2 第一批：HTTP TTS（引擎配置存储 / `@js:` 沙箱 / 合成服务 / 路由；UI 留给后续会话）
import { createTtsStore } from './tts-store';
import { createTtsService } from './tts-service';
import { registerTtsRoutes } from './tts-routes';
// `B6` 书源体检结果（五态 + 质量分 + `dead` 3 天跳过）持久化
import { createSourceHealthStore } from './source-health';
// `#1069` 体检抽样（轮转）——纯函数单独成文件，便于单测（本文件有启动副作用）
import { pickHealthTargets } from './health-pick';
// `#460` 卡死取证看门狗（独立线程量主线程心跳；用户报「卡离线 + cmd 无信息」的判据设施）
import { startStallWatch, trackStart } from './stall-watch';
// `#476` TTY 日志卸载：控制台写挪到 worker 线程（Windows conhost 同步写是 5s stall 真因）
import { installOffloadedLogSink } from './log-sink';
// `#651` 源库：运行时唯一的源存储（SQLite，替代旧的 `source-overlay.ts` JSON 覆盖层）
import { SourceDbLayer } from './source-db';
import { migrateLegacySources } from './source-migrate';
// `#310` 能力事实（hasSearch / hasExplore）—— 抽成纯函数以便单测（见 src/source-caps.ts）
import { computeHasSearch, computeHasExplore, computeWebViewOnly, computeHasContentRule, computeHasStartPage, sourceTypeOf } from './source-caps';
// 前端产物目录解析（纯函数，自己一个文件是为了能单测 —— index.ts 有启动副作用）
import { resolveWebDist, staticCacheControl } from './web-dist';
// `#394` 解析云二级解析（jx 播放页 → 可播直链）—— 可测模块，index 只做接线
import { resolveMediaPage } from './media-resolve';
// `#968`/`#967` 失败负缓存与主机短断路（`createFailureGate` 实例仍由本文件持有并注入 routes/proxy.ts）
import { createFailureGate } from './proxy-guard';
// `#210` 运维：崩溃留痕 + 定时更新书架（两者都可独立单测，index.ts 只做接线）
import { recordCrash } from './crash-log';
import { ShelfUpdater, detailIdFromBookUrl } from './shelf-updater';
import { corsOriginFor, corsPreflightFor } from './cors';
import type { UserDataStore } from '@yuedu/core';
import {
  createWorkerSandboxPool,
  createFileKeyValueStore,
  harvestHosts,
  // `#456` 内嵌真浏览器回传 cookie 的域过滤（与登录窗 harvest 用同一份，别重写）
  pickLoginCookies,
  openUserStore,
  createBlobStore,
  installGcProbe,
  // `#743` P0：三个盲区阻塞埋点之一 —— `/api/proxy` 文本通道（解码/补丁/重写）
  lintSource, // #550 源医生·编辑器内联诊断（与 #542 同一判据）
  sourceKindOf, // #552 源形态判定的唯一实现（inspect 与离线巡检共用）
  // `#1041` 工坊「能力缺口」面板：与源医生 CLI 同一份聚合（判据仍是 L131 的 `missingJavaUsages`）
  summarizeJavaGaps,
  type ValidationIssue,
  // `#386` 引擎接入系统代理（运行期开关，设置页「服务与网络」）
  applySystemProxy,
  // `#439` 响应字节的字符集判定/解码（core 唯一实现）—— `/api/proxy` 文本通路
  // `#470` 非媒体响应在服务端转缓冲：与 core 同一份令牌桶限速 + 体积护栏 + netStats 计数
  // `#457`「响应体像不像 HTML 文档」的唯一判据（文档补丁必须先过它）
  // `#467` 源 header 规则解析的唯一实现（与两引擎同一份；代理侧只走静态 JSON 形态）
  parseStaticSourceHeader,
  isScriptSourceHeader,
  // `#551` 源医生 v2-B/C：单字段试跑 + 选择器探针（复用引擎同一份 AnalyzeRule）
  // `#559` 自取数列表判定（`<js>` + java.ajax）：决定「页面 404」是正常形态还是真故障
  // `#561`/`#562` 自取数占位内容 + 挑战页判定（与字段试跑/物料链同一份判据）
  isChallengePage,
  // `#555` 试跑前置判定：搜索关键词口径（URL 求值已改为 `#557` 的 `evalUrlTemplate`）
  // `#556` 发现规则探针：形态判定 / 真跑分类表 / 语法自动纠正（纯逻辑在 core，端点只做取页）
  // `#557` URL 模板求值（引擎同一套求值器）+ loginUi 规则校验
  /**
   * `#625` URL → 书源识别（上游 `BookshelfViewModel.addBookByUrl`：`,{origin}` → 域名 → pattern）。
   * 纯函数在 core（`source-match.ts`），端点只做「把 registry 里的源投影成候选集」。
   */
  // `#754` DOM 后端启动预热（默认关：YUEDU_DOM_WARMUP=0）+ `/api/diag` 的 worker 状态
  prewarmDomBackend,
} from '@yuedu/core';
import { deriveId } from '@yuedu/facade';
// P0：`/api/*` 的响应结构唯一声明在契约层（前端 `apps/web/src/api.ts` 引用同一份）
import type {
  // `#1055` 源订阅簇
  SourceSubscriptionsPayload,
  // `#1057` 健康检查 / 全链验证簇
  HealthCheckOpts,
  HealthCheckStartResult,
  HealthJob,
  VerifyLogLine,
  VerifyOutcome,
  VerifyStage,
  // `#1058` 源导入 / 导入预览任务 / 净化规则导入预览簇
  SourceInfo,
} from '@yuedu/core/contract';
// `#424`：`/api/proxy` 的媒体流式分支要把 undici 的 web ReadableStream 转成 Node 流管道给客户端
// `#208` 源分享：配置持久化（上传 + 编口令的实现已随路由搬到 `routes/storage/`）
import { DirectLinkUploadConfig } from './share-direct-link';
// `#208` WebDAV：配置持久化（同步/备份实现已随路由搬到 `routes/storage/`）
import { WebDavConfigStore } from './webdav-sync';

/**
 * `#868` **控制台代码页自愈**（Windows）。
 *
 * 现象：服务被「非 start-server.bat」的入口拉起时（例如会话里的临时 `Start-Process` 脚本、
 * 或任何给子进程新建控制台的启动器），新 conhost 的默认代码页是 936(GBK)，而
 * `log-sink.ts` 往 fd 1/2 **裸写 UTF-8 字节** ⇒ 中文变成「娓叉煋灞傦細」这类乱码。
 *
 * 为什么放在服务端而不是只靠启动脚本：代码页是**控制台属性**，谁建了这个控制台就得由谁设。
 * `start-server.bat` / `run-node-cpu.ps1` 已在各自路径上设过（#830），但**外部入口**绕不过去；
 * 服务进程在启动瞬间把自己的控制台改成 65001，才能做到「无论从哪条路径启动/重启，输出一致」。
 *
 * 边界（重要）：
 *  · 输出已重定向到文件/管道（`isTTY=false`）时**跳过** —— 那里没有 conhost 解码，不存在乱码，
 *    也免得在无控制台环境里多起一个 chcp 进程；
 *  · `windowsHide` 必须为 false：true 会给 chcp 一个 **CREATE_NO_WINDOW**（没有控制台），
 *    设不到父进程的 conhost 上，等于白跑；
 *  · 不引入第三方编码库，只用系统自带的 `chcp.com`（与启动脚本同一手段）。
 */
function assertUtf8Console(): void {
  if (process.platform !== 'win32') return;
  if (process.stdout.isTTY !== true && process.stderr.isTTY !== true) return;
  try {
    execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'chcp.com'), ['65001'], {
      stdio: 'ignore',
      windowsHide: false,
    });
  } catch {
    /* chcp 不可用（被策略拦/文件缺失）⇒ 保持原样；调用方日志里仍能看到中文是否正常 */
  }
}
// 必须早于任何中文日志输出（log-sink 按控制台 CP 解码裸 UTF-8 字节）
assertUtf8Console();

// 桌面 bundle 中 import.meta.url 会被 esbuild 替换为 __filename（裸路径，非 file URL）→ 双形态兼容；
// 桌面端也可通过 YUEDU_SERVER_DIR 直接指定目录
function computeServerDir(): string {
  if (process.env.YUEDU_SERVER_DIR) return process.env.YUEDU_SERVER_DIR;
  try {
    const u = import.meta.url;
    if (typeof u === 'string' && u.startsWith('file:')) return path.dirname(fileURLToPath(u));
    if (typeof u === 'string' && u) return path.dirname(u);
  } catch {
    /* fallthrough */
  }
  return process.cwd();
}
const __dirname = computeServerDir();

/**
 * 仓库根 = 从 __dirname 向上找第一个含 `pnpm-workspace.yaml` 的目录。
 * 为什么不能写死 `path.resolve(__dirname, '../../..')`：
 *  - 源码运行时 __dirname = `<repo>/apps/server/src` → 上跳 3 层正好是 repo；
 *  - 桌面 bundle 运行时 YUEDU_SERVER_DIR=apps/desktop 是**相对路径**，`path.resolve` 会按 cwd
 *    展开成 `<repo>/apps/desktop`，再上跳 3 层就落到了**盘根**（曾把 imported-sources.json
 *    写到 F://data//）。按标志文件向上找是确定性做法。
 */
const REPO_ROOT = findRepoRoot(__dirname);
// ---------------------------------------------------------------------------
// 对外句柄：启动侧（index.ts）只需要这四样
// ---------------------------------------------------------------------------
export interface AppHandle {
  /** Fastify 实例（未 listen；测试用 `app.inject()`） */
  app: FastifyInstance;
  /** 监听端口（`PORT` 环境变量，默认 3000） */
  port: number;
  /** 崩溃日志目录（`DATA_DIR/logs`，进程级容错 handler 用） */
  crashLogDir: string;
  /** listen 成功后要做的事：落 PID / 排巡检 / DOM 预热 */
  onListened(): void;
  /** 退出前的收尾：KV 与源库 flush / 关浏览器会话 / 关库 / 清 PID */
  dispose(): void;
}

export function createApp(): AppHandle {
/**
 * `#651` **源只从源库读**：`BOOK_DIR` / `CMS_DIR` / `YUEDU_BOOK_DIR` 全部退役
 * （历史上它们指向「1 源 1 文件」目录，而文件名被当成 id ⇒ 同源两处存、两套 id）。
 * 这里只剩一个`legacySourceDirs()`：给**升级上来的老数据**做一次性搬迁扫描，扫不到就是空。
 */
function legacySourceDirs(): string[] {
  const out: string[] = [];
  const root = path.join(REPO_ROOT, 'data', 'sources');
  try {
    for (const name of fs.readdirSync(root)) {
      if (/^book(-\d+)?$/.test(name) && fs.statSync(path.join(root, name)).isDirectory()) {
        out.push(path.join(root, name));
      }
    }
  } catch {
    /* 没有 data/sources（正常：已迁完并删除） */
  }
  const cms = path.join(REPO_ROOT, 'apps', 'server', 'sources', 'cms');
  if (fs.existsSync(cms)) out.push(cms);
  return out;
}
/** 运行期数据目录（cookies / 用户源覆盖层 / kv）：可用 YUEDU_DATA_DIR 覆盖 */
const DATA_DIR = process.env.YUEDU_DATA_DIR ?? path.join(REPO_ROOT, 'data');
// 远程浏览器下载回传目录（与 yuedu.db 同级）
setRemoteDataDir(DATA_DIR);
/** `B21` 源订阅地址簿（独立 JSON；内容不缓存） */
const sourceSubsStore = createSourceSubsStore(DATA_DIR);
/** `#918` TVBox 订阅链接地址簿（独立 JSON；允许 clan:// / file:// 本地包地址） */
const tvboxSubsStore = createTvboxSubsStore(DATA_DIR);
/** `#919` 当前启用仓库台账（独立 JSON；切换时按它精确清理上一仓的源） */
const tvboxActiveStore = createTvboxActiveStore(DATA_DIR);
/** `#918` TVBox 本地包根：默认 `<DATA_DIR>/TVBox`，可用 YUEDU_TVBOX_ROOT 覆盖 */
const TVBOX_LOCAL_ROOT = process.env.YUEDU_TVBOX_ROOT ?? path.join(DATA_DIR, 'TVBox');
/** `#914` 直播源（TVBox 配置 `lives` 段导入后的落盘位置，独立 JSON） */
const liveStore = createLiveStore(DATA_DIR);
/** `#914` EPG：按「源 + 地址」缓存解析后的 XMLTV（30 分钟），坏地址短期负缓存 */
const liveEpg = createEpgService();
/** `#921` 用户自定义 EPG 地址簿（同一时刻只启用一条；不预置任何地址） */
const epgSourcesStore = createEpgSourcesStore(DATA_DIR);
// `#891` B2：TVBox 本地资产（用户导入的 .py/.js 蜘蛛文件）
const tvboxAssets = createTvboxAssetsStore(DATA_DIR);
const tvboxPackages = createTvboxPackageStore(DATA_DIR);
/** `#1087` 在线 JS 蜘蛛的内容寻址缓存（`<sha256>.js`，源的 raw 里只记 hash 不记绝对路径） */
const SPIDERS_DIR = path.join(DATA_DIR, 'spiders');
// 登录窗口的浏览器 profile 根目录（每个源一个持久子目录：关窗/重启服务都不丢登录态）
setBrowserProfileRoot(path.join(DATA_DIR, 'browser-profiles'));
/**
 * `#816` B5 **六类缓存的分区记账**：服务端四类（封面/漫画/图片/本地书）落盘在
 * `DATA_DIR/cache/<类>/`，配额在 `DATA_DIR/cache-config.json`（设置页有入口）。
 * 浏览器两类（目录/正文）的权威数据在 IndexedDB，本模块只提供配额配置。
 * 启动放后台初始化（第一个请求会 await，不阻塞端口监听）。
 */
const cacheStore = createCacheStore({
  dir: path.join(DATA_DIR, 'cache'),
  configFile: path.join(DATA_DIR, 'cache-config.json'),
});
void cacheStore.init().catch(() => {});

/**
 * **音频缓存**（P1）：独立根目录 `DATA_DIR/audio-cache/`，与六类缓存互不相干。
 * 文件存在即已缓存；`index.json` 只做映射与统计。配额默认 2GB，超限只淘汰 `stream`。
 */
const audioCache = createAudioCache({ dir: path.join(DATA_DIR, 'audio-cache') });
void audioCache.init().catch(() => {});
/**
 * **音频任务历史**（B2 方案 2）：只落 `error` / `cancelled`，独立文件，不写源库。
 * 构造时同步读盘并做一次清理（7 天 / 200 条），所以重启后立刻可查。
 */
const audioJobHistory = createAudioJobHistory({ file: path.join(DATA_DIR, 'audio-job-history.json') });

/**
 * `#515` **服务端设置**（目前只有一项）：渲染是否共享宿主浏览器。
 *
 * 为什么不用环境变量：设置页要能直接开关、且重启后保持 ⇒ 必须落盘 + 运行时生效。
 * 文件独立（`data/browser-config.json`），不污染引擎 kv（`data/kv.json` 是源变量）。
 */
const BROWSER_CFG_FILE = path.join(DATA_DIR, 'browser-config.json');
function readBrowserCfg(): { context?: boolean } {
  try {
    return JSON.parse(fs.readFileSync(BROWSER_CFG_FILE, 'utf-8')) as { context?: boolean };
  } catch {
    return {};
  }
}
function writeBrowserCfg(patch: { context?: boolean }): void {
  const next = { ...readBrowserCfg(), ...patch };
  fs.mkdirSync(path.dirname(BROWSER_CFG_FILE), { recursive: true });
  fs.writeFileSync(BROWSER_CFG_FILE, JSON.stringify(next, null, 2));
}
{
  const cfg0 = readBrowserCfg();
  // 只在配置里有明确布尔值时才覆盖环境变量（否则让 env 决定）
  if (typeof cfg0.context === 'boolean') setBrowserContextMode(cfg0.context);
}
const PORT = Number(process.env.PORT ?? 3000);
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
installOffloadedLogSink({ file: path.join(DATA_DIR, 'server.log') });
startStallWatch({ reportFile: path.join(DATA_DIR, 'stall-report.log') });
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
const blobStore = createBlobStore(DATA_DIR);
const userStoreReady = openUserStore({ dir: DATA_DIR, maintenance: true });
/** 已打开的 store 引用（退出时同步关库并 checkpoint 用；见文件末尾的 signal 处理） */
let userStoreRef: UserDataStore | null = null;
userStoreReady
  .then((r) => {
    userStoreRef = r.store;
    console.log(
      `[yuedu] 用户数据存储：${r.store.kind}（${DATA_DIR}）` +
        (r.degraded ? ` ⚠️ 已降级：${r.reason ?? ''}` : ''),
    );
  })
  .catch((e: unknown) => {
    console.error('[yuedu] 用户数据存储打开失败（书架/进度将不可用）：', e);
  });

// ---------------------------------------------------------------------------
// 启动 EngineHub
// ---------------------------------------------------------------------------
// WebViewProvider 桥：桌面端 Electron 主进程开本地渲染口（环境变量或运行时注册），
// java.webView 经此走真渲染；无桌面端时走**分层渲染器**（远端渲染服务 / 无头 Chromium
// dump-dom / 静态抓取兜底）——见 apps/server/src/renderer.ts。
let renderBridgePort = Number(process.env.YUEDU_RENDER_PORT ?? 0);
/**
 * `#568` P3 站点定制（per-site CSS/JS · 阅读模式开关）的**本地配置存储**。
 * 独立文件（见 `site-customize-store.ts` 头注）；渲染器与阅读壳读同一份。
 */
const siteCustomizeStore = createSiteCustomizeStore(path.join(DATA_DIR, 'site-customize.json'));
/**
 * `B6` **书源体检结果**（五态/质量分/`deadUntil`）。
 * 独立文件：源定义要能干净导入导出，体检结论是「本机事实」，不该随源走。
 */
const sourceHealthStore = createSourceHealthStore(path.join(DATA_DIR, 'source-health.json'), {
  // `#1064` 体检结果里带上**静态能力缺口**（L131：调了桥没实现的 `java.*` ⇒ 静默空值）。
  // `hub` 在本行之后才实例化，但闭包只在体检真正落库时才被调用，不存在 TDZ 问题。
  rawOf: (id) => (hub.sources.get(id)?.raw ?? undefined) as Record<string, unknown> | undefined,
});
/**
 * `#820` **HTTP TTS 引擎配置**（默认关：文件不存在 = 一条引擎都没有）。
 * 独立文件而非用户快照：引擎头里可能有 API Key，备份 ZIP 不能带走（见 `tts-store.ts` 头注）。
 */
const ttsStore = createTtsStore(path.join(DATA_DIR, 'tts-engines.json'));
const webRenderer = createLayeredRenderer({
  bridgePort: () => renderBridgePort,
  // `#568` 渲染输出按站点补注入（唯一注入点在 renderer.ts 的 withCustomize）
  customizeFor: (url) => siteCustomizeStore.match(url),
});
console.log(`[yuedu] 渲染层：${webRenderer.layer()}`);


/**
 * `#495` **反爬触发来源留痕**：`/api/run` 记下「最近一次是哪个客户端（UA/来源页）在访问这个源」，
 * antibot 撞 CF 时把它打出来。
 *
 * 为什么需要：用户报「重启 3000 后没多久任务栏弹起 Chromium（预览是 138阅读网），可我根本没开发现页/搜索」
 * —— 说明有**某个页面/客户端**在后台发请求，但旧日志只记了源 id，定位不到是谁。
 * 只在撞 CF（低频）时输出，不刷屏。
 */
const lastClientOf = new Map<string, { ua: string; ref: string; act: string; at: number }>();

/** `#483` 主机级「已过 CF」记忆：host → 上次成功重放时刻（见下面 antibotReplay 的说明） */
/**
 * `#668` 清关状态**只在 hub 里存一份**（`hub.markCleared / isClearedFor`）。
 * 本文件原先另有一张 `clearedHosts`，与 hub 的 `antibotClearedHosts` 各自更新 ⇒
 * 可能出现「预检说已清关、hub 说冷却中」的自相矛盾；而且预检是 host 级、
 * 目录页清关就跳正文的直连（正文有时本来不需要盾，白等一轮渲染）。
 * 现在两边都问 hub，粒度是「host + 首段路径」。
 */

/**
 * `#667` 挑战页判据**统一到 core 的 `isChallengePage`**（本文件原有一份「只扫前 2KB」的副本）。
 *
 * 副本的问题正是 `#662` 那一类假阳性：它把 `challenge-platform` 当硬特征、又不看体积，
 * 而大页面的 `<head>` 里就有 CF/Turnstile 脚本 ⇒ 真页被判「仍是挑战页」⇒ 多走一轮重放/弹窗。
 * core 那份带体积门（泛化特征只在 ≤20KB 时算），语义唯一。性能上多扫几百 KB 可以忽略（毫秒级）。
 */
const looksLikeChallengePage = (h: string): boolean => isChallengePage(String(h ?? '')).challenge;

/**
 * `#564` **有头浏览器过盾（唯一实现）** —— 引擎的 antibot 重放与试跑探针共用这一份。
 *
 * ★ 为什么必须**有头**（`acquireSession` 默认 `headless:false` + `findFullChromium()`）：
 *   用户实测（138阅读网🌟，2026-10-22）：无头（`chrome-headless-shell` 的 `--dump-dom`）
 *   拿回来永远是被 CF 认出来的挑战页；**有头完整 Chrome** 才能跑完 CF 的 JS 挑战拿到正文。
 *   窗口用 `--window-position=-3200,-2400` 挪到屏幕外 + `bringToFront:false` + `activate:false`
 *   ⇒ 用户全程看不到窗口（`#488` 实测口径），看得见的是真正需要人工时的**内嵌验证窗**浮层。
 *
 * 流程：拉起/接管该源的常驻有头会话 → 同一次渲染里 `delayMs` 等挑战跑完（CF 的定时器挑战
 *   在 load 之后还要 3~8s；分两次渲染无效，每次都是新 tab 从头开始）→ 仍是挑战页 ⇒ 冷启动
 *   再等一轮 → 成功则回收会话 cookie 进源 CookieJar → 仍失败则（可选）开内嵌验证窗让用户人工过。
 */
/**
 * `#658` 验证窗**按源冷却**：同一源 2 分钟内不重复开窗（详见调用点注释）。
 * 用户实测 138阅读网：详情/目录/正文三个不同 URL 轮流撞盾 ⇒ 按 URL 去重等于没去重。
 */
/**
 * `#967` 代理失败负缓存：同 URL 15 分钟内不再重试、同 host 60 秒内失败 3 次则短路 5 分钟。
 * `#1009` 封面收紧：连续失败 3 次 ⇒ 该图床短路 **2 分钟**（避免慢图床在整个刷图窗口反复排队）；
 * URL 负缓存 5 分钟。只影响封面（非封面失败不进这个 gate）。
 */
const proxyFailureGate = createFailureGate({
  urlTtlMs: 5 * 60_000,
  hostWindowMs: 60_000,
  hostFailThreshold: 3,
  hostBlockMs: 2 * 60_000,
});

const VERIFY_POPUP_COOLDOWN_MS = 120_000;
const verificationPopupAt = new Map<string, number>();
/**
 * `#675` **最近一次为某源开出来的验证窗**（sourceId → 会话）。
 *
 * 用户实测（菠萝猫小说 v2.2）：点分类时浏览器确实起来了、状态栏能看到验证码页面，
 * 但 Web 界面**一点反应都没有**（浮层没弹）⇒ 前端根本没收到 `needVerification`。
 *
 * 真因在这条链上：反爬重放（`antibotPassPage`）自己开了窗，但随后 `run` 抛错，
 * 而 `needVerification()` 只查 `verificationForSource()`（`bySource` 索引）——
 * 一旦会话处于 `failed`/刚被替换/索引没写进去，就返回 undefined ⇒ 前端只会看到一句
 * 「NETWORK@request」，没人告诉他要过验证。
 *
 * 这里多记一份「刚开过的窗」，作为兜底：只要它不是 closed，就照样把 sessionId 交回前端。
 */
const lastOpenedVerify = new Map<string, { id: string; url: string; phase: string }>();
/** `#669` 每个源最近一次「从浏览器收割 Cookie」的时间（节流，见 antibotPassPage） */
const lastCookieHarvestAt = new Map<string, number>();

async function antibotPassPage(
  url: string,
  sourceId: string,
  opts: { openVerification?: boolean; background?: boolean } = {},
): Promise<{ html: string; via?: string; cleared?: boolean }> {
  if (opts.background) return { html: '', via: '后台任务（不起有头）' };
  /**
   * `#731` 这一层是「有头过盾」的唯一入口，上游既有纯 URL 也有**缓存键**
   * （`hub.renderChallenge` 曾经把 `${sourceId}|${url}` 传进来）⇒ 先归一化再渲染/导航。
   * 非法串在这里抛，日志能直接看到原始串，不会再变成 Chromium 的英文 `Cannot navigate to invalid URL`。
   */
  url = normalizeNavUrl(url);
  await acquireSession(sessionKeyOf(sourceId), {
    // `#488` 带上要渲染的 URL：不传 ⇒ `finishAcquire` 不会建/不导航 pageTarget ⇒ 窗口里只剩 about:blank
    url,
    extraArgs: ['--window-position=-3200,-2400'],
    pinned: true,
    bringToFront: false,
  });
  // 接管旧进程也要立刻挪出屏幕（启动参数传不进已存在的进程，用 CDP 兜底挪一次）
  try {
    const sOff = await getSession(sessionKeyOf(sourceId));
    if (sOff) await moveWindowOffscreen(sOff);
  } catch {
    /* 挪不动不影响结果 */
  }
  touchSession(sessionKeyOf(sourceId)); // `#490` 重放不经过 acquire ⇒ 手动续期
  {
    const c = lastClientOf.get(String(sourceId));
    if (c) {
      console.warn(`[hub] antibot 触发来源：${sourceId} · act=${c.act} · ua=${c.ua || '(无)'} · ref=${c.ref || '(无)'}`);
    }
  }
  const warm = hub.isClearedFor(url);
  const waitMs = warm ? 1200 : 6500;
  let html = await renderWithSession(url, { sourceId, delayMs: waitMs, timeoutMs: warm ? 12_000 : 20_000, activate: false, preferVisible: true, settleMs: warm ? 6_000 : 12_000, rawText: true });
  const tooSmall = (h: string): boolean => !h || h.length < 500;
  /**
   * `#565` **「太短」也是没渲出来**（判据与引擎 antibot 同一条：`!h || h.length < 500`）：
   * 清关会话的 1.2s 快路径实测会取到 **39 字节的半截 DOM**（`<html><head></head><body></body></html>`）
   * —— 它不是挑战页（没有盾方特征词）⇒ 只按特征复查就会**把半截页当成功**：
   * 前端拿到 0 卡物料、搜索试跑「过了盾」却列不出东西（黄金屋实测踩到）。
   * 旧代码只在 warm 时重试；冷路径同样可能半截 ⇒ 一并重试一轮再判。
   */
  if (html && (looksLikeChallengePage(html) || tooSmall(html))) {
    await new Promise((r2) => setTimeout(r2, warm ? 3000 : 6000));
    html = await renderWithSession(url, { sourceId, delayMs: 6500, timeoutMs: 20_000, activate: false, preferVisible: true, settleMs: warm ? 6_000 : 12_000, rawText: true });
  }
  /**
   * `#664` **第三次机会**：实测「瞬时限流」的挑战常在 3~8s 内自己过去，
   * 而两次取不到就判「需人工」→ 弹窗 → 用户被挡（日志里同一 URL 几秒后又成功）。
   * 多给一轮（不再加长等待，只多一次取页），成本约 0.5~2s。
   */
  if (html && (looksLikeChallengePage(html) || tooSmall(html))) {
    await new Promise((r3) => setTimeout(r3, 1500));
    html = await renderWithSession(url, { sourceId, delayMs: 4000, timeoutMs: 15_000, activate: false, preferVisible: true, settleMs: 6_000, rawText: true });
  }
  try {
    const sBlank = await getSession(sessionKeyOf(sourceId));
    if (sBlank) await closeBlankTabs(sBlank);
  } catch {
    /* 收不收都不影响结果 */
  }
  if (!html || looksLikeChallengePage(html) || tooSmall(html)) {
    /**
     * `#664` **已清关的 host 本次失败按「瞬时被限流」处理：不弹窗、不清清关标记。**
     *
     * 用户实测 138阅读网：同一 URL 先报 `渲染后仍是挑战页（需人工过验证）` → 弹窗 → `渲染返回空`，
     * 几秒后**同样的 URL 又成功了**（`133508650` 失败，`133508655/657/659` 之后都取到）。
     * 也就是说这批失败是「快速连续翻章触发 CF 限流」，不是闸真的重新立起来 ——
     * 而弹一次窗就把用户正在读的页面盖住，反而更难受。
     *
     * 判据：该 host 在 `CLEARED_TTL_MS`（30min）内渲染成功过 ⇒ 不再弹窗；
     * 也不删 `clearedHosts`（否则预检失效，后面每个请求又要先吃一次 403）。
     */
    const hostFresh = hub.isClearedFor(url);
    if (hostFresh) {
      console.warn(
        `[hub] antibot-replay 本次未取到（疑似瞬时限流）⇒ 已清关 host 不再弹窗：${sourceId} · ${String(url).slice(0, 100)}`,
      );
      return { html: '', via: '本次未取到（已清关 host，不弹窗）' };
    }
    // `#668` 不清清关记忆：瞬时失败不代表闸重新立起来（清了会让后续每个请求白吃一次 403）
    console.warn(`[hub] antibot-replay 渲染后仍是挑战页（需人工过验证）：${sourceId} · ${String(url).slice(0, 100)}`);
    /**
     * `#668` **弹窗判定收敛成单一入口 + 显式优先级**（此前三条抑制规则散落在两处，难推理）：
     *   ① 该 URL 族已清关（`hub.isClearedFor`）⇒ **绝不弹**（本次按瞬时失败处理，上面已 return）；
     *   ② 该源 2 分钟内弹过 ⇒ 不弹（防「详情/目录/正文」三个 URL 轮流弹出盖住页面）；
     *   ③ 其余才弹。
     * 返回值里带上原因，日志与调用方都能直接看出是哪一条生效。
     */
    if (opts.openVerification) {
      /**
       * `#658` **同一源 2 分钟内只弹一次浮层**（用户实测 138阅读网：点内容卡片弹一次、
       * 点目录又弹一次、每次都要等一轮渲染 —— 页面被反复盖住，反而进不去详情页）。
       *
       * 为什么按源而不是按 URL：用户看到的「弹窗风暴」是**一本书的不同请求轮流撞盾**
       * （详情页 / 章节目录 / 正文各一个 URL），按 URL 去重等于没去重。
       * 冷却期内仍然返回空 HTML（调用方照旧降级），只是不再抢焦点开新窗。
       */
      const lastPop = verificationPopupAt.get(sourceId) ?? 0;
      if (Date.now() - lastPop < VERIFY_POPUP_COOLDOWN_MS) {
        const left = Math.ceil((VERIFY_POPUP_COOLDOWN_MS - (Date.now() - lastPop)) / 1000);
        console.warn(`[hub] 验证窗冷却中（${left}s 内不重复弹）⇒ 本次不再开窗：${sourceId} · ${String(url).slice(0, 90)}`);
      } else {
        verificationPopupAt.set(sourceId, Date.now());
        try {
          const v = await openVerification({ sourceId, url, ...(await verificationFingerprint(sourceId)) });
          lastOpenedVerify.set(sourceId, { id: v.id, url: v.url, phase: v.phase });
          console.warn(`[hub] antibot-replay ⇒ 已开内嵌验证窗 ${v.id}（前端弹浮层让用户在页内过验证）`);
        } catch (e) {
          console.warn(`[hub] antibot-replay ⇒ 开内嵌验证窗失败：${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    return { html: '', via: '有头也未过盾' };
  }
  hub.markCleared(url);
  /**
   * `#669` **Cookie 回收节流**（用户问：「每次都回收么？不是过闸时拿到就一直用么？」）。
   *
   * 事实：过闸拿到 clearance 后，后续请求确实一直带着同一批 Cookie 在用；
   * 每章都 `Network.getAllCookies` 再 merge 一遍是**多余的往返**（一次 CDP 调用 + 一次落盘）。
   * 现在只在三种情况收：① 该源还从没收到过；② 距上次收割 > 90s；③ 本次是「刚清关」（`warm=false`，
   * 通常正是 clearance 刚拿到那一刻）。
   */
  const lastHarvest = lastCookieHarvestAt.get(sourceId) ?? 0;
  const shouldHarvest = !warm || Date.now() - lastHarvest > 90_000;
  // 只要这一轮决定收割就登记时间（无论 warm 与否）——否则 warm 路径永远不更新，
  // 下一章又会因为「距上次 >90s」再收一次，节流形同虚设。
  if (shouldHarvest) lastCookieHarvestAt.set(sourceId, Date.now());
  try {
    const s = shouldHarvest ? await getSession(sessionKeyOf(sourceId)) : null;
    if (s) {
      const all = await readCookiesViaCdp(s);
      const src = hub.sources.get(sourceId);
      const siteRoot = String((src?.raw as Record<string, unknown> | undefined)?.['bookSourceUrl'] ?? '').split('#')[0] ?? url;
      const hosts = harvestHosts([siteRoot, url]).filter(Boolean);
      const { picked } = pickLoginCookies(
        all.map((c) => ({ name: String(c.name ?? '').trim(), value: String(c.value ?? ''), domain: String(c.domain ?? ''), path: '/' })),
        hosts,
      );
      const map: Record<string, string> = {};
      for (const c of picked) map[c.name] = c.value;
      if (Object.keys(map).length) {
        hub.mergeSourceCookies(sourceId, map);
        try {
          persistSourceCookies();
        } catch {
          /* 落盘失败不影响 */
        }
        console.log(`[hub] antibot-replay 回收 cookie ${Object.keys(map).length} 条 → ${sourceId}`);
      }
    }
  } catch {
    /* 回收失败不影响 */
  }
  return { html, via: warm ? '有头会话（已清关快路径）' : '有头 Chromium 过盾', cleared: true };
}

/**
 * `#658` **过闸会话的 UA**（sourceId → UA；验证清关时由 `setVerifyUaSink` 写入）。
 *
 * 为什么放在 hub 之前：`makeContext` 每个请求都要问它（见 HubOptions.sessionUaOf）。
 *
 * `#731` **必须持久化**：旧实现只放内存，服务一重启（用户日常就会重启）UA 就丢了，
 * 而 `cf_clearance` / `acw_sc__v2` 这类凭据仍留在 cookies.json 里 ⇒ 引擎拿「旧 UA + 有效凭据」
 * 去请求 ⇒ 指纹不匹配 ⇒ 403 ⇒ 又弹验证窗。落盘文件很小（源 id → UA 一行）。
 */
const SESSION_UA_FILE = process.env.YUEDU_SESSION_UA_FILE ?? path.join(DATA_DIR, 'session-ua.json');
const sessionUaBySource = new Map<string, string>();
function loadSessionUa(): void {
  try {
    const o = JSON.parse(fs.readFileSync(SESSION_UA_FILE, 'utf8')) as Record<string, unknown>;
    for (const [k, v] of Object.entries(o ?? {})) {
      if (typeof v === 'string' && v.trim()) sessionUaBySource.set(k, v.trim());
    }
    console.log(`[yuedu] 已加载 ${sessionUaBySource.size} 条过闸 UA（${SESSION_UA_FILE}）`);
  } catch {
    /* 首次运行没有该文件：正常 */
  }
}
function persistSessionUa(): void {
  try {
    fs.mkdirSync(path.dirname(SESSION_UA_FILE), { recursive: true });
    fs.writeFileSync(SESSION_UA_FILE, JSON.stringify(Object.fromEntries(sessionUaBySource), null, 2) + '\n', 'utf8');
  } catch (e) {
    console.warn(`[yuedu] 过闸 UA 落盘失败：${e instanceof Error ? e.message : String(e)}`);
  }
}
/** 写入 + 落盘（`setVerifyUaSink` / 验证码回收都走这一条，避免两处各写一遍） */
function setSessionUa(sourceId: string, ua: string): void {
  if (!sourceId || !ua) return;
  sessionUaBySource.set(sourceId, ua);
  persistSessionUa();
}
loadSessionUa();
const sessionUaOf = (id: string): string | undefined => sessionUaBySource.get(id);

/** `#746` 键值存储文件（子进程只读同一份；写回统一由主进程执行） */
const KV_FILE = process.env.YUEDU_KV_FILE ?? path.join(DATA_DIR, 'kv.json');
/**
 * `#757` E：把「文件 KV」本体单独留一份引用 —— 加解密包装层（`createVaultStore`）只暴露
 * `get/set/delete`，拿不到 `stats()/flushSync()`；`/api/diag.kv` 与退出 flush 都要用本体。
 */
const kvStore = createFileKeyValueStore(KV_FILE);
const hubKvStore = createVaultStore(kvStore);

/** `#668` 先声明后赋值：`antibotPreflight` 要回调 `hub` 自己（清关状态唯一真源），
 *  直接 `const hub = new EngineHub({ antibotPreflight: () => hub.… })` 会形成类型自引用（TS7022）。 */
let hub!: EngineHub;
hub = new EngineHub({
  sessionUaOf,
  timeoutMs: 60_000, // Legado callTimeout（HttpHelper.kt:62）
  /**
   * `#608` **单个动作的总超时**（默认 120s，可用 `YUEDU_RUN_TIMEOUT_MS` 覆盖）。
   *
   * 为什么要有：HTTP 请求必须有界，否则慢源把一次 `/api/run` 挂死几分钟，前端心跳判「服务离线」。
   * 与上游的差异：上游只有**单请求** `callTimeout=60s`，没有动作总预算 ⇒ 慢源在 App 里能一直等。
   * 所以这个值是「产品取舍」而不是移植缺失：网络差/慢站多时调大即可（毫秒）。
   */
  ...(Number(process.env.YUEDU_RUN_TIMEOUT_MS) > 0
    ? { runTimeoutMs: Number(process.env.YUEDU_RUN_TIMEOUT_MS) }
    : {}),
  // M4：worker 池沙箱 —— ctx.sandbox 的 JS 在独立线程执行，硬超时自动 terminate
  sandbox: createWorkerSandboxPool({ size: 4, defaultTimeoutMs: 10_000 }),
  webRenderer,
  /**
   * `#676` `java.webView(html, url, js)` → 真浏览器三段 CDP
   * （navigate(base) → setDocumentContent → evaluate(returnByValue)）。
   * 这是爱看吧这类「注入脚本 + 同步 XHR」的源能读到正文的唯一通道。
   */
  renderHtmlScript: (html: string, baseUrl: string, js: string, sid: string) =>
    renderHtmlScript(html, baseUrl, js, { sourceId: sid }),
  /**
   * `#727` `java.getVerificationCode(imageUrl)`：
   * 拉起/复用该源常驻 Chromium（屏幕外）→ 桌面端内置窗口显示验证码画面 → 用户输入 →
   * 回收 Cookie（与登录窗同一落点）→ 把 code 返回给脚本。60s 超时/关窗取消都会 reject。
   */
  verificationCode: (imageUrl: string, sourceId: string) => {
    /**
     * 收割 Cookie 的域候选要把**源站**带上：验证码图常挂在 CDN/第三方域，
     * 只按图片地址筛会把「本次页面加载新种的源站 Cookie」一起丢掉（见 verification-code.ts）。
     */
    const raw = hub.sources.get(sourceId)?.raw as Record<string, unknown> | undefined;
    const srcUrl = String(raw?.['bookSourceUrl'] ?? '');
    return requestVerificationCode(sourceId, imageUrl, { hosts: harvestHosts([imageUrl, srcUrl]) });
  },
  /**
   * `#481` **反爬自动重放**：引擎请求撞 403/503 + WAF 特征页 ⇒ 用该源的 CDP 常驻会话
   * 渲染重放（同一会话 = 带着登录态/已过的人机验证），并把会话 cookie 回收进源 CookieJar
   * （best-effort，落 COOKIES_FILE）。环境开关：`YUEDU_ANTIBOT_REPLAY=0` 关闭。
   */
  antibotReplay:
    String(process.env.YUEDU_ANTIBOT_REPLAY ?? '').toLowerCase() === '0'
      ? undefined
      : async (url, sourceId, ctx) => {
          /**
           *  **后台任务撞 CF ⇒ 不起有头、静默跳过**（用户实测的真凶：
           * 每 60min 遍历书架逐本拉 detail，13txt 那本一撞 CF 就弹出 Chromium —— 而用户根本没在操作）。
           * 后台任务拿到的是「本轮这源没有新内容」，用户主动访问时才会起有头 + 弹验证浮层。
           */
          if (ctx?.background) {
            console.warn(
              `[hub] antibot: 后台任务撞 WAF ⇒ 跳过（不起有头）· ${sourceId} · ${String(url).slice(0, 90)}`,
            );
            return null;
          }
          /**
           * `#946` **资源类 URL 不起有头**（用户实测：体检 qyyuapi 三源时弹出 Chromium，打开的是
           * `https://<host>/dy/js/…/sortUrl.js` 这种脚本原文）。
           *
           * 为什么必须拦：那些 URL 是源的 `jsLib`/`sortUrl` 外链脚本，要的是**文件字节**，
           * 不是渲染后的 HTML；开浏览器既拿不到 cookie，也解决不了「本机到该 host 时通时不通」。
           * 正确做法是 `jslib-mirror` 兜底（`packages/core/src/net/jslib-mirror.ts`）：
           * 网络失败读 `data/jslib-mirror/<host>/<path>`，连续失败到阈值再提示用户手动放文件。
           */
          if (/\.(?:js|mjs|css|map|json|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|mp4|m4s|ts|m3u8)(?:\?|#|$)/i.test(String(url))) {
            if (process.env['YUEDU_ANTIBOT_DEBUG']) {
              console.warn(`[hub] antibot: 资源类 URL 不起有头 · ${sourceId} · ${String(url).slice(0, 90)}`);
            }
            return null;
          }
          /**
           *  实现**只留一份**：有头过盾的完整流程在 ；
           * 这里只补「撞盾后要不要开内嵌验证窗」这一条调用方差异。
           */
          const r = await antibotPassPage(url, sourceId, { openVerification: true });
          return r.html ? { html: r.html } : null;
        },

  /**
   * `#519` **已清关 host 直接渲染**：`clearedHosts` 记录「该 host 最近一次渲染成功」，
   * 30 分钟内对该 host 的新 URL 不再先发一次注定 403 的 HTTP（实测 Node fetch 对 13txt
   * 恒 403，curl 同期 200 —— 差异是 TLS 指纹），直接进重放，省一次往返。
   */
  antibotPreflight: (url: string): boolean => hub.isClearedFor(url),
  // 共享存储（落盘）：源变量（七猫分组）、发现页输入（infoMap）等按源状态必须跨请求存活。
  // 路径统一走 DATA_DIR（= REPO_ROOT/data，可用 YUEDU_DATA_DIR 覆盖）——REPO_ROOT 由
  // findRepoRoot 按 pnpm-workspace.yaml 定位，不再靠 __dirname 上跳层数（曾落到盘根）。
  // `#616`：登录信息/登录头**落盘加密**（上游 `BaseSource.kt:255-325` 的 AES `userInfo`）；
  // 包在存储层 ⇒ 引擎侧 6 处读写点无需改动，也不会漏。
  // `#746` B1：`hubKvStore` 同时是「子进程写回」的唯一执行点（单写者：子进程只发起，主进程落盘）。
  storage: hubKvStore,
});
hub.registerEngine(new LegadoEngine());
hub.registerEngine(new MacCmsEngine());
hub.registerEngine(new RssEngine());
// `#891` S6：jar 源需要 JVM 侧车。惰性创建（首个 jar 请求才编桩/起进程），
// 常驻进程在 server 关闭时释放。
const sidecarAssets = resolveSidecarAssets({ repoRoot: REPO_ROOT });
if (sidecarAssets.missing) {
  // 不阻断启动：不碰 jar 源的用户完全用不到它。但必须在日志里点名找过哪些位置，
  // 否则「发布版 jar 源全红、开发机全绿」这类事故要花很久才能定位。
  console.log(
    `[tvbox-jar] ⚠️ 未找到 sidecar 资产（jar 源将报「缺少适配层」）。找过：\n  ${sidecarAssets.tried.join('\n  ')}`,
  );
} else {
  console.log(`[tvbox-jar] 适配层资产：${sidecarAssets.dir}`);
}
/**
 * `#964` 资产索引：jar / 脱壳产物 统一登记到 `data/assets/manifest.json`。
 * 服务端与 jar 运行时**共用同一个实例**（同一份 manifest，避免并发写坏）。
 */
/**
 * `#964` TTL 配置落盘 `data/assets/config.json`（`{ttlDays}`）。读坏 ⇒ 默认 7 天。
 * 只允许 `3/7/30/0`（0=永久），与设置页选项一致。
 */
function assetConfigFile(): string {
  return path.join(DATA_DIR, 'assets', 'config.json');
}
function readAssetTtlDays(): number {
  try {
    const j = JSON.parse(fs.readFileSync(assetConfigFile(), 'utf8')) as { ttlDays?: unknown };
    const n = Number(j.ttlDays);
    return (ASSET_TTL_DAYS as readonly number[]).includes(n) ? n : DEFAULT_ASSET_TTL_DAYS;
  } catch {
    return DEFAULT_ASSET_TTL_DAYS;
  }
}

const assetStore = new AssetStore({
  root: DATA_DIR,
  defaultTtlMs: ttlDaysToMs(readAssetTtlDays()),
});
const tvboxJarRuntime = createTvboxJarRuntime({
  cacheRoot: path.join(DATA_DIR, 'tvbox-assets'),
  assets: assetStore,
  // `#893` 网盘 cookie：每次 prepare 现读配置（用户改完立即生效，不用重启）
  cookies: () => loadTvboxCookies(DATA_DIR),
  sidecarAssets: sidecarAssets.dir,
  onLog: (m: string) => console.log(`[tvbox-jar] ${m}`),
});
// `#891` E：py 源需要 CPython 侧车（本地资产 / 在线 .py / 本地包 → 子进程）
const pySidecarAssets = resolvePySidecarAssets({ repoRoot: REPO_ROOT });
if (pySidecarAssets.missing) {
  console.log(
    `[tvbox-py] ⚠️ 未找到 CPython 侧车资产（py 源将报「缺少 runner」）。找过：\n  ${pySidecarAssets.tried.join('\n  ')}`,
  );
} else {
  console.log(`[tvbox-py] 侧车资产：${pySidecarAssets.dir}`);
}
const tvboxPyRuntime = createTvboxPyRuntime({
  cacheRoot: path.join(DATA_DIR, 'tvbox-assets'),
  assetsDir: pySidecarAssets.dir,
  assets: tvboxAssets,
  packages: tvboxPackages,
  onLog: (m: string) => console.log(`[tvbox-py] ${m}`),
});
  hub.registerEngine(new TvBoxEngine({
    jarRuntime: tvboxJarRuntime,
    pyRuntime: tvboxPyRuntime,
    // 用户自备解析接口：每次播放读一次配置（文件很小，省掉失效缓存的问题）
    resolveParse: (target: string) => buildParseUrl(loadTvboxParse(DATA_DIR).parseUrl, target),
    // `#891` C4：catvod 的相对依赖（`./lib/cat.js`）——本地资产按文件名、本地包按包内路径
    catvodModuleLoader: createCatvodModuleLoader({ assets: tvboxAssets, packages: tvboxPackages }),
  }));
hub.registerEngine(new DemoEngine());
// 演示源：仅供本地 UI 验证完整链路（不参与真实解析）
hub.importSource(
  { name: '演示源', kind: 'demo' },
  { id: 'demo', preferred: 'demo', state: { enabled: true, searchEnabled: true, exploreEnabled: true } },
);

const COOKIES_FILE = process.env.YUEDU_COOKIES_FILE ?? path.join(DATA_DIR, 'cookies.json');

/**
 * `#616` **Cookie 落盘加密**：`cookies.json` 里是 `cf_clearance` / 登录 session，
 * 价值等同密码，明文落盘等于「把钥匙放在门垫下」（备份/分享/目录拷贝一次就漏）。
 *
 * 统一收口到这两个函数 —— 之前有 **9 处** `writeFileSync(COOKIES_FILE, JSON.stringify(...))`
 * 散在各端点，逐处改必漏；现在所有写路径都走 `persistSourceCookies()`。
 *
 * 兼容：读到**旧明文文件**时原样返回并就地加密回写一次（迁移），不丢登录态。
 */
function persistSourceCookies(): void {
  try {
    fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
    fs.writeFileSync(COOKIES_FILE, sealJsonFile(hub.exportSourceCookies()));
  } catch {
    /* 持久化失败不影响内存态 */
  }
}

/**
 * 把响应的 `Set-Cookie` 合并进源 Cookie 串（2026-12-10）。
 *
 * 为什么必须有：/api/proxy（GET/POST 两条半边）此前**只发 Cookie、不回收 Set-Cookie** ⇒
 * 「先 bootstrap 拿会话、再 playback」这类站内 API 流程必失效：
 * 实测 🍊柚子短剧，代理 POST `/api/account/bootstrap` 拿到 `Set-Cookie` 但没落进源 CookieStore，
 * 紧接着 POST `/api/playback/...` 仍 401「请刷新页面以恢复账户」⇒ 播放页一直转圈。
 *
 * 语义按 Cookie 名覆盖（同名替换、其余保留）；`Max-Age=0`/过期直接删。
 */
function mergeSetCookieIntoSource(sid: string | undefined, setCookie: unknown): void {
  if (!sid) return;
  const list = Array.isArray(setCookie) ? setCookie : typeof setCookie === 'string' ? [setCookie] : [];
  if (!list.length) return;
  const jar = new Map<string, string>();
  for (const pair of String(hub.getSourceCookies(sid) ?? '').split(';')) {
    const k = pair.split('=')[0]?.trim();
    if (!k) continue;
    jar.set(k, pair.trim());
  }
  let changed = false;
  for (const raw of list) {
    const first = String(raw ?? '').split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    const expired = /max-age\s*=\s*0\b/i.test(String(raw)) || value === '';
    if (expired) {
      if (jar.delete(name)) changed = true;
      continue;
    }
    const next = `${name}=${value}`;
    if (jar.get(name) !== next) {
      jar.set(name, next);
      changed = true;
    }
  }
  if (!changed) return;
  hub.setSourceCookies(sid, [...jar.values()].join('; '));
  persistSourceCookies();
}
function readSourceCookies(): Record<string, string> {
  try {
    const text = fs.readFileSync(COOKIES_FILE, 'utf-8');
    const { data, sealed, failed } = openJsonFile<Record<string, string>>(text);
    if (failed) {
      /**
       * 换机 / `data/vault.key` 丢失：登录态解不开，只能按没有处理 —— 但**必须留痕**（铁律 3）。
       *
       * **不能就这么放着**（2026-10-26 实测踩到）：`persistSourceCookies()` 会在下一次写 Cookie 时**直接覆盖**
       * 这个文件 ⇒ 万一密钥还在别处（备份 / 另一台机 / 旧 `data/` 拷贝），连找回的机会都没了。
       * 所以这里把它**改名留档**（`cookies.json.bad-<时间戳>`），再按空登录态继续。
       * 同时把两边的 mtime 打出来 —— 「密钥比 Cookie 文件新」就是最直接的判据
       * （2026-10-26 实测：cookies 10-25 11:30 / vault.key 10-25 18:59 ⇒ 密钥被重建过）。
       */
      const keyFile = process.env['YUEDU_VAULT_KEY_FILE'] ?? path.join(DATA_DIR, 'vault.key');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
      const bad = `${COOKIES_FILE}.bad-${stamp}`;
      try {
        fs.renameSync(COOKIES_FILE, bad);
      } catch {
        /* 改名失败也不阻断启动 */
      }
      const mt = (p: string): string => {
        try {
          return new Date(fs.statSync(p).mtimeMs).toISOString().replace('T', ' ').slice(0, 19);
        } catch {
          return '(缺失)';
        }
      };
      console.warn(
        `[yuedu] Cookie 文件解密失败（密钥不匹配？）⇒ 按空登录态启动；` +
          `原文件已留档为 ${bad}\n` +
          `         判据：Cookie 文件 ${mt(bad)} · 密钥文件 ${mt(keyFile)}` +
          `（密钥比 Cookie 新 ⇒ 密钥被重建过，旧登录态无法找回，需重新登录相关源）`,
      );
      return {};
    }
    if (!data) return {};
    if (!sealed) {
      // 旧明文 ⇒ 迁移：加密回写一次
      fs.writeFileSync(COOKIES_FILE, sealJsonFile(data));
    }
    return data;
  } catch {
    return {};
  }
}

/**
 * ★★ `#483`：**Cookie 恢复必须排在源加载之后**（原来在 `hub.loadDir` 之前 ⇒ 全军覆没）。
 *
 * `hub.setSourceCookies()` 的第一行是 `if (!this.sources.has(sourceId)) return false` —— 源还没
 * 注册时它**静默失败**。实测（138阅读网）：`cookies.json` 里明明存着 `cf_clearance`，重启后
 * 每一个 URL 依旧撞 CF 挑战页 ⇒ 又走一遍反爬重放（每切一次分类弹一次浏览器）。
 * 现在挪到 `overlay.apply()` 之后，并给「源不存在」补一条 warn（铁律 3：兜底必须留痕）。
 */
function restoreSourceCookies(): void {
  if (!fs.existsSync(COOKIES_FILE)) return;
  try {
    const saved = readSourceCookies();
    let ok = 0;
    let missed = 0;
    for (const [id, cookie] of Object.entries(saved)) {
      if (hub.setSourceCookies(id, cookie)) ok += 1;
      else missed += 1;
    }
    console.log(`[yuedu] 已恢复 ${ok} 个源的登录 Cookie${missed ? `（${missed} 个源未注册，已跳过）` : ''}`);
  } catch {
    console.warn(`[yuedu] Cookie 文件解析失败，已跳过恢复：${COOKIES_FILE}`);
  }
}

// `#386` 引擎系统代理：独立文件持久化（`#238` 纪律——配置不进 300ms 防抖 KV），启动即恢复
const NETWORK_PROXY_FILE = process.env.YUEDU_NETWORK_PROXY_FILE ?? path.join(DATA_DIR, 'network-proxy.json');
function loadNetworkProxyConfig(): { enabled: boolean; url: string } {
  try {
    const cfg = JSON.parse(fs.readFileSync(NETWORK_PROXY_FILE, 'utf-8')) as { enabled?: boolean; url?: string };
    return { enabled: cfg.enabled === true, url: typeof cfg.url === 'string' ? cfg.url : '' };
  } catch {
    return { enabled: false, url: '' };
  }
}
{
  const cfg = loadNetworkProxyConfig();
  if (cfg.enabled) {
    const r = applySystemProxy(true, cfg.url);
    console.log(`[yuedu] 系统代理已恢复：${r.ok ? (cfg.url || '(环境变量)') : `失败 ${r.error ?? ''}`}`);
  }
}
function saveNetworkProxyConfig(cfg: { enabled: boolean; url: string }): void {
  try {
    fs.mkdirSync(path.dirname(NETWORK_PROXY_FILE), { recursive: true });
    fs.writeFileSync(NETWORK_PROXY_FILE, JSON.stringify(cfg, null, 2), 'utf-8');
  } catch (e) {
    console.warn(`[yuedu] 系统代理配置写盘失败：${String((e as Error)?.message ?? e)}`);
  }
}

const LOGIN_INFO_FILE = process.env.YUEDU_LOGIN_INFO_FILE ?? path.join(DATA_DIR, 'login-info.json');
if (fs.existsSync(LOGIN_INFO_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(LOGIN_INFO_FILE, 'utf-8')) as Record<string, Record<string, string>>;
    let n = 0;
    for (const [id, info] of Object.entries(saved)) if (hub.setSourceLoginInfo(id, info)) n++;
    console.log(`[yuedu] 已恢复 ${n} 个源的登录信息（账号/密码）`);
  } catch {
    /* 忽略坏文件 */
  }
}

// ---- 源库（`#651` **单一存储**；旧的「文件源目录 + JSON 覆盖层」已退役）----
/**
 * `#651` 运行时唯一的源存储 = `data/yuedu.db` 的 `sources` / `sources_trash`。
 *
 * 为什么换掉旧的两处（`data/sources/book-482/*.json` + `data/imported-sources.json`）：
 *  · 同一个源可能在两处各存一份、id 还不一样（实测 速读谷 / 📚木里聚合）⇒ 按名字只翻一处
 *    就会「找不到源文件」——这正是用户报的原话；
 *  · 目录形态要求「文件名即 id」，而文件名必须 `safeSourceId` 安全化（多对一）⇒ **身份被文件名绑架**，
 *    id 会漂移。上游 legado 没有这个概念：`book_sources` 表 + `bookSourceUrl` 主键。
 * @see ../packages/core/src/source-store/sqlite.ts  （上游逐条对照 + 2000 源实测）
 * @see ./source-db.ts                                （hub 适配层，方法名与旧覆盖层一一对应）
 */
const SOURCE_DB_FILE = process.env.YUEDU_SOURCE_DB ?? path.join(DATA_DIR, 'yuedu.db');
const sourceDbOpen = SourceDb.open({ file: SOURCE_DB_FILE });
for (const w of sourceDbOpen.warnings) console.warn(`[yuedu] ⚠️ ${w}`);

const IMPORTED_FILE = process.env.YUEDU_IMPORTED_FILE ?? path.join(DATA_DIR, 'imported-sources.json');

/**
 * 首次启动（表空）时只做一件事：**搬迁旧数据**（目录 + 覆盖层，一次性、幂等）。
 *
 * 不再有「种子文件」这一路：`#1042` 起**安装即空库**，所有源一律由使用者自己导入
 * （界面导入 / `node scripts/src.mts import <文件>`）。理由：
 *  ① 发布包本来就不带任何源，种子只在本机开发时存在 ⇒ 两套行为没有意义；
 *  ② 静默铺底会让用户分不清「我自己导入的」和「软件替我塞的」。
 * 空库不是错误，但**必须喊出来**（静默空库会让用户以为「源全丢了」）。
 */

if (sourceDbOpen.db.count() === 0) {
  /**
   * 只扫**真实旧数据**（`data/sources/book-*` 与老 CMS 目录）；`tests/` 已整体删除，
   * 不存在「误把测试夹具当用户源搬进库」的可能了（`#560` 的坑）。
   */
  const legacyDirs = legacySourceDirs();
  const hasLegacy = fs.existsSync(IMPORTED_FILE) || legacyDirs.some((d) => fs.existsSync(d));
  if (hasLegacy) {
    /**
     * 搬迁的**去重规则**（见 `source-migrate.ts` 头注）：同一 `bookSourceUrl` 以目录源为准，
     * 因为书架 `books.origin` 引用的是目录源的 id（实测速读谷有 9 本书挂在它上面）。
     */
    migrateLegacySources({
      db: sourceDbOpen.db,
      dirs: legacyDirs,
      ...(fs.existsSync(IMPORTED_FILE) ? { overlayFile: IMPORTED_FILE } : {}),
      log: (m) => console.log(`[yuedu] ${m}`),
    });
  }
  if (sourceDbOpen.db.count() === 0) {
    console.warn(
      `[yuedu] ⚠️ 源库为空（${SOURCE_DB_FILE}）：安装即空库是预期状态，所有源由使用者自己导入。` +
        `用界面导入，或 node scripts/src.mts import <文件>。`,
    );
  }
}

const sourceLayer = new SourceDbLayer(sourceDbOpen.db, hub);
const ov = sourceLayer.apply();

// `#483`：源都注册完了才恢复 Cookie（顺序错了会静默全丢，见上面 restoreSourceCookies 的说明）
restoreSourceCookies();

/**
 * `#560` 的教训保留在这里：**起服务必须把「源从哪来、有多少」喊出来**。
 * 旧版喊的是目录（`BOOK_DIR`），现在喊的是库文件 + 条数 + 回收站条数。
 */
console.log(
  `[yuedu] 源库：${SOURCE_DB_FILE}（${sourceLayer.size} 条 · 回收站 ${sourceLayer.removedIds().length} 条）` +
    `；本次装载 ${ov.restored} 条` +
    (ov.failed ? ` / 失败 ${ov.failed}` : '') +
    `；引擎：${hub.registry.list().map((e) => e.kind).join(', ')}`,
);

/**
 * `#746` B1：**批处理子进程**（源体检 / 静态校验 / 批量在线校验）。
 *
 * 为什么搬：这三条路径会跑源 JS + 同步 HTTP（`l1-eval`/`sync-http`），批量时把主线程按死
 * ⇒ 用户侧表现为「看目录时服务卡住」。搬到独立进程后主线程只剩 IPC 收发。
 *
 * 单写者（B1）：子进程只读 `yuedu.db` / `kv.json`；它的 set/delete 经 `onKvWrite` 回到
 * `hubKvStore` 执行，**落盘只发生在主进程**。体检结果/源标记同理（子进程只回结果）。
 *
 * 关停：`YUEDU_BATCH_PROCESS=0` ⇒ 所有调用点回落旧的同进程实现（行为与 `#746` 之前一致）。
 */
const batchRunner: BatchRunner = createBatchRunner({
  env: {
    YUEDU_DATA_DIR: DATA_DIR,
    YUEDU_SOURCE_DB: SOURCE_DB_FILE,
    YUEDU_KV_FILE: KV_FILE,
    YUEDU_COOKIES_FILE: COOKIES_FILE,
    // 子进程不跑定时巡检（巡检调度只在主进程）
    YUEDU_DOCTOR_PATROL: '0',
  },
  log: (m) => console.log(m),
  onKvWrite: (k, v) => {
    void (v === null ? hubKvStore.delete(k) : hubKvStore.set(k, v));
  },
  /**
   * `#753` B2：子进程登录产出的 Cookie 回来 —— **主进程是唯一物理写者**。
   *  · 子进程只回**该源**的 map（不回整份 cookies.json），这里合并进 CookieJar 再统一落盘；
   *  · 登录路由在 B2 路径下**不再自己** `persistSourceCookies()`（同一键只有一条写入发起路径）。
   */
  onCookieWrite: (sourceId, cookies) => {
    if (cookies) hub.mergeSourceCookies(sourceId, cookies);
    else hub.setSourceCookies(sourceId, '');
    persistSourceCookies();
  },
});
if (batchProcessEnabled()) {
  console.log(`[batch] B1 批处理子进程已启用（YUEDU_BATCH_PROCESS=${process.env['YUEDU_BATCH_PROCESS'] ?? '默认开'}）`);
}
if (b2ProcessEnabled()) {
  console.log('[batch] B2 重活下放已启用（YUEDU_B2_PROCESS=1）：登录求值→子进程，源变更→reload+版本闸');
  /**
   * **B2 预热**：子进程第一次任务要装载 763 源（实测 8~10s）。启动后在空闲时先付掉这笔钱，
   * 免得用户第一次点「登录」等 10s（`[stall] slow（循环仍活）` 那条就是这么来的）。
   * 失败只记日志 —— 下次真实任务会重启并装载。
   */
  setTimeout(() => {
    const t0 = Date.now();
    void batchRunner
      .run('warmup')
      .then((r) => console.log(`[batch] B2 预热完成：${JSON.stringify(r)} · ${Date.now() - t0}ms`))
      .catch((e) => console.warn(`[batch] B2 预热失败（不影响功能）：${e instanceof Error ? e.message : String(e)}`));
  }, 1500).unref?.();
}

/**
 * 源改动统一落盘入口（**只有一条路**）：
 *  · raw  → 整行写回源库（`remember` 排队 + `persist` 一次事务）
 *  · state→ 同一行三个列，不再有「文件源开关寄存在覆盖层」的第二套映射
 */
function persistSource(id: string): void {
  sourceLayer.remember(id);
  sourceLayer.persist();
}

/**
 * `#753` B2：源库变更后的**子进程失效钩子**。
 *
 * 只在「用户改了源」的路径上调（导入 / 编辑保存 / 删除 / 恢复 / 开关）——
 * 批量校验的回放打标（`persistSource`）**不算**：那会每跑完一个校验任务就 bump 版本、
 * 让子进程丢一次快照（下次任务白付 6s 冷启动）。
 *
 * 版本号递增后：
 *  · 已有子进程 ⇒ 推 `reload`，在飞任务结束后丢 hub 快照；
 *  · 没有子进程 ⇒ 下次 fork 的第一次任务带新版本；
 *  · 在飞任务的结果版本已旧 ⇒ 到主进程被 `stale` 闸**丢弃**（不会把旧快照结果写回新状态）。
 *  `YUEDU_B2_PROCESS` 关时调用仍安全（只是多一次版本号自增，没人消费；不给子进程推送也无人订阅）。
 */
function markSourcesChanged(reason: string): void {
  if (!b2ProcessEnabled()) return;
  batchRunner.notifySourcesChanged(reason);
}

// ---------------------------------------------------------------------------
// Fastify
// ---------------------------------------------------------------------------
// bodyLimit 上调到 256MB：大源合集（20~30MB 粘贴/上传）不会再被 413 拒。
const app = Fastify({ logger: false, bodyLimit: 256 * 1024 * 1024 });

// CORS：**白名单，不是通配**。判据与理由见 `cors.ts`（那里能测；本文件有 app.listen 副作用、不可测）。
// 一句话版：原先是 `*` 且 `/api` 无鉴权 ⇒ 本机任意网页能读走用户数据与源登录凭据；
// 而前端全部走相对路径 `/api`（开发走 vite proxy、生产同源）⇒ 收紧后合法路径一个都不受影响。
app.addHook('onRequest', async (req, reply) => {
  const allow = corsOriginFor(req.headers.origin);
  if (allow) {
    reply.header('Access-Control-Allow-Origin', allow); // 回显来源，**不是 `*`**
    reply.header('Vary', 'Origin');
    reply.header('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'content-type');
  } else {
    // `#375` 沙箱 iframe 对 `/api/proxy` 的预检放行（`#326` GET 特例的预检半边）。
    // 判据与安全论证见 `cors.ts` 的 `corsPreflightFor` —— 不满足特例 ⇒ 依旧一个头都不加。
    const pre = corsPreflightFor(
      req.headers.origin,
      req.method,
      req.url,
      req.headers['access-control-request-headers'],
    );
    if (pre) for (const [k, v] of Object.entries(pre)) reply.header(k, v);
  }
  // ★ 不在白名单 ⇒ **一个 CORS 头都不加**，浏览器据此拒绝把响应交给调用方。
  //  （服务端没法阻止请求本身；能阻止的是「被跨源页面读到」。被拦下的写入也会因预检失败而不发生。）
  if (req.method === 'OPTIONS') reply.code(204).send();
});

/* `#477`（2026-10-16）：**全请求埋点** —— TTY 日志之外仍有 5~70s 同步停摆
   （`recover ms=17367/62313/70562`），`diag.blocks` 只对得上 `data-persist`(912ms) ⇒
   还有一条**未埋点的同步路径**，发生在 listen 后 / 首次请求。
   把**每个请求**都变成一个可追踪动作：停摆发生时，看门狗快照（`inflightSnapshot`）
   就能直接点名「卡死时在飞的是哪个请求」—— 首要嫌疑是静态文件服务的
   `fs.readFileSync`（server-bundle 18MB / web dist assets，首访 + Defender 扫描），
   但**先取证再定罪**。收尾走 onSend + onResponse 双保险（trackEnd 幂等，重复调用无害）。 */
type StallEnd = { __stallEnd?: () => void };
app.addHook('onRequest', async (req) => {
  (req as unknown as StallEnd).__stallEnd = trackStart(`req ${req.method} ${String(req.url).slice(0, 90)}`);
});
app.addHook('onSend', async (req) => {
  (req as unknown as StallEnd).__stallEnd?.();
});
app.addHook('onResponse', async (req) => {
  (req as unknown as StallEnd).__stallEnd?.();
});

function publicSource(s: ReturnType<EngineHub['listSources']>[number]): SourceInfo {
  const raw = (s.raw ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string) : undefined);
  const num = (k: string) => (typeof raw[k] === 'number' ? (raw[k] as number) : undefined);
  return {
    id: s.id,
    kind: s.kind,
    name: s.name,
    /**
     * `#335` **源的源地址**（`bookSourceUrl` / `sourceUrl`）。
     * 为什么必须下发：`id` 是它**有损规范化**后的形态（路径里的 `/` 也被换成 `_`），
     * 反解不回原地址；而「网页型订阅源直接打开阅读页」需要**原地址**去取页。
     */
    url: str('bookSourceUrl') ?? str('sourceUrl') ?? '',
    /**
     * `#307` **源图标** —— 用户口径：「legado 订阅源有 `sourceIcon` 项，如果设置了，
     * 应加载该地址指向图标；加载失败，或未设置：按我们目前的形式（首字母头像）」。
     *
     * ★ 字段出处（已核实，不猜测）：上游 `RssSource.sourceIcon`（`RssSource.kt:21`）。
     *   `BookSource` **没有**图标字段（grep `Icon` 零命中）⇒ 书源这边恒空、走首字母头像。
     *   前端只负责「有就显示、失败就回落」，不认上游字段名。
     */
    icon: str('sourceIcon'),
    state: s.state,
    addedAt: s.addedAt,
    group: str('bookSourceGroup') ?? str('group'),
    customOrder: num('customOrder'),
    respondTime: num('respondTime'),
    comment: str('bookSourceComment'),
    loginUrl: str('loginUrl'),
    lastUpdateTime: num('lastUpdateTime'),
    // 登录形态：none / url、config-url（开登录页）· js（执行脚本）· ui（loginUi 表单/按钮）
    // ⚠️ 必须带 loginUi 一起判：`ui` 形态由 loginUi 决定（loginUrl 只是它内部的 login() 脚本）。
    // 只传 loginUrl 时禁漫天堂这类源会被误报成 'js'，前端源列表的登录标记与实际对话框不一致。
    /**
     * `#979` 收尾：**JS 源（`mainJs`）的登录形态**。
     * 这类源没有 `loginUrl` 字段 —— 登录能力写在脚本里：
     *  · `loginUi` + `loginAction` 成对声明 ⇒ `ui`（动态登录界面，LoginUiV2）；
     *  · 只有 `login()` ⇒ `js`（服务端直接跑）；
     *  照抄 `isJsSource` / 能力判据会让「源列表的登录标记」与实际对话框不一致，所以这里同源判定。
     */
    ...(() => {
      const mainJs = str('mainJs');
      if (!mainJs) {
        return {
          loginKind: classifyLoginUrl(str('loginUrl'), str('loginUi')).kind,
          loginNeedBrowser: classifyLoginUrl(str('loginUrl'), str('loginUi')).needBrowser,
        };
      }
      const fns = new Set(
        [...mainJs.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ').matchAll(
          /(?:^|[;\n])\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
        )].map((m) => m[1]!),
      );
      const hasUi = fns.has('loginUi') && fns.has('loginAction');
      return { loginKind: hasUi ? 'ui' : fns.has('login') ? 'js' : 'none', loginNeedBrowser: false };
    })(),
    hasLoginInfo: Object.keys(hub.getSourceLoginInfo(s.id)).length > 0,
    // 是否具备发现能力：对齐 Legado BookSourcePart.hasExploreUrl
    // （`exploreUrl is not null and trim(exploreUrl) <> ''`）+ DAO「发现」查询的
    // `enabledExplore = 1 and hasExploreUrl = 1`。ruleExplore 只是解析规则，
    // 没有 exploreUrl 的源在 Legado 发现页里根本不出现。
    /**
     * ⚠️ 上面这条是 `exploreEnabled`（**用户开关**），与 `hasExplore`（**能力事实**）正交。
     *    RSS 订阅源**没有**发现开关（上游 `RssSource` 无 `enabledExplore`，见 `#310`），
     *    前端据此不为它渲染滑块；同时发现页对 rss **不读** `exploreEnabled`
     *    （`apps/web/src/utils/source-gate.ts` 的 `exploreUsable`）——
     *    否则该值一旦被写脏，源会从发现页消失却没有任何开关能恢复。
     *
     * `#310`：判据已抽到 `./source-caps.ts`（`computeHasExplore`）以便单测。
     */
    hasExplore: computeHasExplore(s.kind, raw),
    /**
     * `#293` **是否具备搜索能力**（源列表的「搜索」滑块 / 🔍 按钮、发现页的 ⌕ 搜索按钮
     * 全部以它为准 —— 没有搜索规则的源点了也没结果，入口不该出现）。
     *
     * `#310`：判据已抽到 `./source-caps.ts`（`computeHasSearch`），
     * 含「补上 `rss` 分支」的完整依据 —— 那边有单测（`src/__tests__/source-caps.test.ts`）。
     */
    hasSearch: computeHasSearch(s.kind, raw),
    /**
     * `#335` **网页型订阅源**（`singleUrl === true`）：点开就是一张网页，
     * 发现页应对它「点源 ⇒ 直接打开阅读页」（判据唯一实现见 `source-caps.ts`）。
     */
    webViewOnly: computeWebViewOnly(s.kind, raw),
    /**
     * `#1008` **订阅源有没有正文规则**（`ruleContent` / `ruleDescription` 非空）。
     * 发现页据此决定点文章时「跑规则」还是「加载原网页」（判据见 `source-caps.ts`）。
     */
    hasContentRule: computeHasContentRule(s.kind, raw),
    /**
     * `#404` **订阅源有「启动页」**（`startHtml` 非空）—— 发现页据此决定是否去调
     * `action=start` 取启动页 HTML。判据唯一实现见 `source-caps.ts`（静态近似，
     * 真值以 `start` 返回的 `html` 是否非空为准）。
     */
    hasStartPage: computeHasStartPage(s.kind, raw),
    /**
     * `#583` **源自绘 UI 的两个开关**（Legado `BookSource.customButton` / `eventListener`）：
     *  · `customButton`   ⇒ 详情页应显示一枚「源按钮」，点击发 `clickCustomButton`；
     *  · `eventListener`  ⇒ 源会处理 `callBackJs`（七猫：点书名/按钮弹书评面板）。
     *
     * 前端据此决定是否渲染按钮 —— 没有这两个开关的源一个像素都不多。
     */
    customButton: raw['customButton'] === true,
    eventListener: raw['eventListener'] === true,
    /**
     * `#237` **源类型**（文本 / 音频 / 图片 / 文件 / 视频）—— 发现页与规则工坊的筛选下拉要用。
     *
     * ## 数据来源：上游 `BookSource.bookSourceType`（`BookSource.kt:41`，默认 0）
     * ⚠️ **别和 `kind` 搞混**：`kind` 是**引擎**（legado / maccms / demo），
     *   `sourceType` 才是**源产出的内容形态**。两者正交：maccms 源是 `video` 型，
     *   legado 源可以是文本也可以是视频（红牛资源 `bookSourceType=2` 是图片型）。
     *
     * ## 映射照抄引擎侧 `mapKind`（`engine-legado/src/engine.ts:1217`）
     * 1=音频 2=图片 3=文件 4=视频，**其余（含 0 / 缺省）= 文本**。
     * ★ 为什么不直接让前端读 raw：raw 是**引擎私有结构**（maccms/demo 根本没有这个字段），
     *   前端直接读等于把「上游字段名」泄漏到界面层，两边一漂移就出错。
     *   CMS 源恒 `video`（AppleCMS 就是影视站）—— 这是**能力层面的事实**，不是配置。
     */
    // `#893m` 传 raw：TVBox 音乐源（「🎵┃库库┃音乐」这类）要判成 audio，
    // 否则前端会把它交给视频播放浮层（详细判据见 `source-caps.ts` 的 `isTvBoxMusicSite`）。
    sourceType: sourceTypeOf(s.kind, num('bookSourceType'), raw),
    /**
     * `#238` **是否处于置顶态** —— 由服务端的置顶名单决定（不是前端拿 `customOrder` 猜的）。
     *
     * 为什么必须服务端给：多源置顶时，好几个源的 `customOrder` 都比别的小
     * ⇒ 前端「严格小于其余所有源」那种判据**只可能有一个**成立。
     */
    pinned: pinState.ids.includes(s.id),
    /**
     * `B6` **体检结果**（五态 + 质量分 + `deadUntil`）。
     * 前端：源管理列表展示质量列/五态标记；搜索与换源的候选排序按 `effectiveSourceQuality`；
     * `dead` 且未过期的源不参与搜索/换源（`isSourceHealthDeadActive`）。
     */
    health: sourceHealthStore.get(s.id),
  };
}


// 列出已注册引擎
// 内部：桌面端注册/注销 WebViewProvider 渲染桥端口（本机 127.0.0.1，无鉴权）
app.post<{ Body: { port?: number } }>('/api/internal/renderer', async (req, reply) => {
  const port = Number(req.body?.port ?? 0);
  renderBridgePort = port > 0 ? port : 0;
  return reply.send({ ok: true, renderBridgePort });
});

app.get('/api/engines', async () => hub.registry.list());

/**
 * `#1009` **轻量健康探针**（前端心跳唯一入口）。
 *
 * 为什么不用 `/api/engines`：它会读整份源注册表（485~1000+ 条）并序列化，
 * 属于**业务数据**；服务端被慢代理拖住时前端不应该靠它来判「服务是否活着」。
 * 这里只回进程事实（不碰源库、不进 hub），毫秒级返回，且明确禁止缓存 ——
 * 心跳必须看到**当下**的进程状态。
 */
app.get('/api/health', async (_req, reply) => {
  reply.header('cache-control', 'no-store');
  return {
    ok: true,
    pid: process.pid,
    uptimeSec: Math.round(process.uptime()),
    serverTime: Date.now(),
  };
});

// 批4 C4-6：用户数据路由簇已拆到 `routes/user-data.ts`
// （两段注册：`registerUserHealth` 与原位置一致；`registerUserData` 在 `#210` 运维块之后）
const userDataRoutes = createUserDataRoutes(app, {
  dataDir: DATA_DIR,
  blobStore,
  userStoreReady,
  userStoreOr503,
  cacheStore,
  resolveImportInput,
});
userDataRoutes.registerUserHealth();

/** 取用户数据存储；不可用时回 503 并返回 null（避免每个端点重复 try/catch） */
async function userStoreOr503(reply: FastifyReply): Promise<UserDataStore | null> {
  try {
    const { store, degraded } = await userStoreReady;
    // 降级（JSON 回落实现）对调用方是重要信息：性能差一个数量级，暴露在响应头里便于排查
    if (degraded) reply.header('x-yuedu-user-store-degraded', '1');
    return store;
  } catch (e) {
    void reply.code(503).send({
      error: 'USER_STORE_UNAVAILABLE',
      detail: String(e instanceof Error ? e.message : e),
    });
    return null;
  }
}

/* ============================================================================
 * `#210` 定时更新书架（调度器 + 端点见 /api/shelf-update*）
 * 依赖注入：store 与 hub 都是本文件的既有单例，这里只包一层。
 * ========================================================================== */
const CRASH_LOG_DIR = path.join(DATA_DIR, 'logs');
const shelfUpdater = new ShelfUpdater({
  dataDir: DATA_DIR,
  gapMs: 300,
  listBooks: async () => {
    const { store } = await userStoreReady;
    return store.listBooks();
  },
  // ★ `#302` 两处修复（2026-10-06 用户实测「整轮 14 本全失败」）：
  // ① detail 的 id 不能直接用书行的 bookUrl（那是 encodeItemKey 主键，含 `%00` 分隔符）——
  //    maccms 书会 SELECTOR_MISS、legado 书 URL 前面多了 sourceId 段。先还原成引擎认识的 id。
  // ② saveBook 传的是**补丁**（只有 bookUrl/type/lastCheck* 几个键），直接 upsert 会让
  //    其余字段全是 undefined ⇒ node:sqlite 报「Provided value cannot be bound to SQLite
  //    parameter 1」⇒ 凡是 detail 拉成功的书也全被记成失败。必须先取原行合并。
  saveBook: async (b) => {
    const { store } = await userStoreReady;
    const cur = await store.getBook(b.bookUrl);
    if (!cur) {
      // 书在整轮跑到一半时被移出了书架：不复活、不硬造行（造行必然缺字段）——但必须留痕
      console.warn(`[shelf-update] 书已不在书架，跳过写回：${b.bookUrl}`);
      return;
    }
    await store.upsertBook(normalizeLocalBookOriginName({ ...cur, ...b }));
  },
  // detail 走 hub（护栏/池/trace/超时全部在那层生效）——这里只把「detail 的 id = bookUrl」钉死
  fetchDetail: async (sourceId, bookUrl) =>
    (await hub.run(
      'detail',
      sourceId,
      {
        action: 'detail',
        id: detailIdFromBookUrl(bookUrl),
      },
      undefined,
      // `#496` 书架定时更新是**后台任务** ⇒ 撞 WAF 时不要起有头（用户没在操作）
      { background: true },
    )) as UnifiedDetail,
  recordCrash: (message) => void recordCrash('record', new Error(message), CRASH_LOG_DIR),
});
shelfUpdater.loadConfig(); // 启动即读配置并起 60s 懒时钟（读不到文件 = 默认开 / 60 分钟）

userDataRoutes.registerUserData();

// 列出已导入源
/**
 * `#756` C 前台在飞闸（`#747` 的 `foregroundBusy` 升级为可观测模块）。
 * 维护者：`/api/run`、`/api/run/stream`、`/api/aggregate/search` 三条**交互**路径。
 * ★ 新加交互路由时必须成对 `enter()/leave()` —— 漏一条就会复现「流式详情被图片解密拖到 8~9s」
 * （受控实验：40 张 300ms 同步解密图 + `/api/run/stream`，详情 0.9s → 6.8~8.4s）。
 *
 * 批4 C4-7：声明位置前移到 system 簇注册之前（`createForegroundGate` 是纯构造、无副作用），
 * 以便把它**按值**注入 `routes/system.ts`（`/api/diag` 的 `priority` 段与 `?reset=1` 要读同一实例）。
 */
const foregroundGate = createForegroundGate({ yieldMaxMs: 5_000 });

// 批4 C4-7 / Task5：运维 / 诊断 / 资源缓存 / 浏览器开关路由簇
// （`routes/system/{assets,diag,shelf,ops}.ts` + `browser-cache.ts`；按原注册位置分两处调用，保 printRoutes 顺序）
registerAssetRoutes(app, { dataDir: DATA_DIR, assetStore, assetConfigFile, readAssetTtlDays });
registerDiagRoutes(app, {
  dataDir: DATA_DIR,
  hub,
  kvStore,
  sourceDbFile: SOURCE_DB_FILE,
  sourceDbOpen,
  sourceLayer,
  foregroundGate,
});
registerShelfRoutes(app, { hub, shelfUpdater });
registerOpsRoutes(app, {
  dataDir: DATA_DIR,
  port: PORT,
  sourceDbFile: SOURCE_DB_FILE,
  kvStore,
  batchRunner,
  crashLogDir: CRASH_LOG_DIR,
  clearPidFile,
});

// 批4 C4-5 / Task5：源库路由簇（`routes/sources/{crud,import,health,export}.ts`）。
// 10 段注册在 `app.ts` 里本来就被其它簇隔开 ⇒ 逐个注册函数，调用点留在原位置，保 printRoutes 顺序。
const sourceDeps = {
  hub,
  sourceLayer,
  batchRunner,
  sourceHealthStore,
  liveStore,
  spidersDir: SPIDERS_DIR,
  persistSource,
  markSourcesChanged,
  publicSource,
  pruneSpiders,
  importSourceLabel,
  liveSourceName,
  resolveImportInput,
  livePreviewOf,
  replaceSourceById,
  removeSourceById,
  getPinState: () => pinState,
  savePins,
  isPinned: (id: string) => isPinned(id),
  applyPinOrder,
  getVerifyJobs: () => verifyJobs,
  getHealthJobs: () => healthJobs,
  publicHealthJob,
  getShareDlConfig: () => shareDlConfig,
};
registerSourceListRoutes(app, sourceDeps);
/**
 * `#1018` **在线规则缓存回收**：`DATA_DIR/spiders/` 是内容寻址缓存，只增不删会一路涨。
 *
 * 引用集来自各源 raw 的 `_ruleSha256`（换仓库/刷新规则后的旧 sha 就没人引用了）；
 * 只删未引用的文件，被引用的永不删（删了该源下次编译就找不到规则）。
 * 只在「导入完成 / 手动刷新规则」后调一次，不在热路径上。
 */
function pruneSpiders(reason: string): void {
  try {
    const referenced = new Set<string>();
    for (const s of hub.sources.list()) {
      const sha = String((s.raw as Record<string, unknown> | undefined)?.['_ruleSha256'] ?? '').trim();
      if (sha) referenced.add(sha);
    }
    const r = pruneSpiderCache(SPIDERS_DIR, referenced, { onLog: (m) => app.log.info(m) });
    if (r.deleted) {
      app.log.info(`[spider] 缓存回收（${reason}）：剩余 ${r.files} 个 / ${Math.round(r.bytes / 1024)}KB`);
    }
  } catch {
    /* 回收失败不影响导入/刷新本体 */
  }
}

registerSourceRuleRoutes(app, sourceDeps);
/** 服务端抓取导入 URL（限 http(s)、10MB、15s） */
async function fetchImportOnce(
  url: string,
  ua: string,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': ua, Accept: 'application/json,text/plain,*/*' },
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: describeFetchError(res.status) };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 60 * 1024 * 1024) return { ok: false, error: '文件超过 60MB，请改用「上传文件」' };
    return { ok: true, text: buf.toString('utf-8') };
  } catch (e) {
    return { ok: false, error: `抓取失败：${String(e instanceof Error ? e.message : e)}` };
  }
}

/**
 * 抓取导入文本（`#891`）。
 *
 * ★ 必须先用 **TVBox 的 UA**：实测 `tvbox.xn--4kq62z5rby2qupq9ub.top` 这类站点按 UA 分发 ——
 * `okhttp/3.14.9` 拿到的是真配置（还伪装成 `image/jpeg`），浏览器 UA 只给「线路导航页」。
 * 拿不到配置再退回浏览器 UA（少数站点反过来歧视 okhttp）；
 * 两次都是网页 ⇒ 当导航页处理，抽出里面的配置地址让用户选，而不是丢一句「无法识别外壳」。
 */
async function fetchImportText(url: string): Promise<{ ok: true; text: string } | { ok: false; error: string; navCandidates?: string[] }> {
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: '只支持 http(s) 地址' };

  let got = await fetchImportOnce(url, importUa());
  if (got.ok && !looksLikeHtml(got.text)) return got;

  // 换个身份再试一次（浏览器 UA）
  const second = await fetchImportOnce(url, BROWSER_UA);
  if (second.ok && !looksLikeHtml(second.text)) return second;

  const final = got.ok ? got : second;
  if (!final.ok) return final;

  // 两次都是网页：可能是「线路导航页」，把候选地址找出来给用户
  const candidates = extractConfigUrls(final.text);
  if (candidates.length) {
    return {
      ok: false,
      error: `该地址是「线路导航页」而不是配置本身（${explainNonConfig(final.text) ?? '返回网页'}）。请改用下面其中一条`,
      /** `#891` 结构化候选：前端渲染成可点击的线路卡片 */
      navCandidates: candidates,
    };
  }
  return { ok: false, error: explainNonConfig(final.text) ?? '返回内容不是配置' };
}

/**
 * 把配置里每个站点的 `jar` / `ext` / 相对 `api` 补成绝对地址（按配置自身地址解析）。
 *
 * 为什么在导入期做而不是运行时：运行时只能看到一条源，已经不知道它当初从哪个地址来的；
 * 而导入这一刻 base URL 是确知的。补完之后，`jarStore.ensure()` 拿到的永远是可直接下载的地址。
 */
function absolutizeConfigJson(json: unknown, baseUrl: string): unknown {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return json;
  const o = json as Record<string, unknown>;
  const sites = o['sites'];
  if (!Array.isArray(sites)) return json;
  const fixed = sites.map((s) =>
    s && typeof s === 'object' && !Array.isArray(s) ? absolutizeSite(s as never, baseUrl) : s,
  );
  return { ...o, sites: fixed };
}

/**
 * `#891` **多仓自动展开**：把 `{"urls":[…]}` 清单抓成一份合并配置。
 *
 * 为什么要自动做（而不是让用户先点「展开」）：用户拿到的「订阅地址」十有八九就是多仓清单，
 * 要求他理解「单仓/多仓」的区别没有意义。这里展开完再交给既有导入链路，
 * 预览、去重、分诊计数**全部复用**，多仓不需要第二条链路。
 *
 * 三条纪律：
 *  1. **子仓库失败不致命**：12 个仓库挂 1 个是常态，失败的记进 note 让人知道，其余照常合并；
 *  2. **相对地址要按清单地址补全**（`new URL(rel, baseUrl)`）—— 很多清单里写的是 `./api.json`；
 *  3. **`clan://` / `file://` 子项服务端读不到**（那是用户本地包），如实标注并引导用「本地包导入」。
 */
/** 子仓抓取预算（含嵌套各层）。在线实测有 100 仓的清单，30 太小 ⇒ 环境变量可调 */
const TVBOX_REPO_MAX = Math.max(1, Number(process.env['YUEDU_TVBOX_REPO_MAX'] ?? 60) || 60);
/** 下钻层数：真实存在「子仓本身就是多仓」的二级清单 */
const TVBOX_REPO_DEPTH = Math.max(1, Number(process.env['YUEDU_TVBOX_REPO_DEPTH'] ?? 2) || 2);
/**
 * 多仓展开的**总时间预算**（毫秒）。实测尾部死地址会把 54 仓拖过 2 分钟，
 * 与其无限等，不如到点收工并如实说明还剩几个未抓。
 */
const TVBOX_REPO_BUDGET_MS = Math.max(10_000, Number(process.env['YUEDU_TVBOX_REPO_BUDGET_MS'] ?? 120_000) || 120_000);
/** 一次并发抓几个子仓库：全量并发会在慢站点上把事件循环挤住 */
const TVBOX_REPO_CONCURRENCY = 6;

/**
 * 展开结果的短期缓存：**预览与提交必须看到同一份展开结果**。
 *
 * 为什么必须有：提交时按 `onlyIndexes`（用户勾的行号）入库。若两次展开之间某个子仓库
 * 从可用变失败，合并后的站点顺序就变了 ⇒ 用户勾的是第 3 行，实际入库的却是第 5 条。
 * 这种错位比「导入失败」危险得多（静默导错）。⇒ 同一份清单 10 分钟内复用第一次的展开结果。
 */
const repoExpansionCache = new Map<string, { text: string; note?: string; at: number }>();
const REPO_EXPANSION_TTL_MS = 10 * 60 * 1000;
const REPO_EXPANSION_MAX = 20;

function repoCacheKey(text: string, baseUrl: string): string {
  // 用「清单原文 + baseUrl」做键：粘贴与 URL 两条路都不会互相污染
  return `${baseUrl}\u0000${text}`;
}

/** 多仓展开进度（透传给 engine 的 expandRepoTree） */
type RepoProgress = (p: { fetched: number; declared: number; depth: number }) => void;

async function expandTvBoxRepo(
  text: string,
  baseUrl: string,
  onProgress?: RepoProgress,
): Promise<{ text: string; note?: string } | undefined> {
  const shell = unwrapConfigShell(text);
  if (!shell.ok || shell.json === undefined) return undefined;
  if (detectRepoScope(shell.json) !== 'multi') return undefined;

  const key = repoCacheKey(text, baseUrl);
  const hit = repoExpansionCache.get(key);
  if (hit && Date.now() - hit.at < REPO_EXPANSION_TTL_MS) {
    return hit.note !== undefined ? { text: hit.text, note: hit.note } : { text: hit.text };
  }

  const tree = await expandRepoTree(shell.json, baseUrl, {
    fetchText: async (u: string) => {
      const got = await fetchImportText(u);
      return got.ok ? got.text : undefined;
    },
    maxRepos: TVBOX_REPO_MAX,
    maxDepth: TVBOX_REPO_DEPTH,
    concurrency: TVBOX_REPO_CONCURRENCY,
    budgetMs: TVBOX_REPO_BUDGET_MS,
    ...(onProgress ? { onProgress } : {}),
  });
  if (!tree.children.length) return undefined;

  const merged = mergeRepoConfigs(tree.children);
  const notes = [`多仓已展开：${merged.stats.ok}/${merged.stats.repos} 个子仓库可用`];
  if (merged.stats.dup) notes.push(`跨仓重复 ${merged.stats.dup} 条已合并`);
  for (const n of tree.notes) notes.push(n);
  if (merged.failed.length) {
    const names = merged.failed.slice(0, 3).map((f) => f.name).join('、');
    notes.push(`失败 ${merged.failed.length} 个：${names}${merged.failed.length > 3 ? ' 等' : ''}`);
  }
  const expandedText = JSON.stringify(merged.config);
  const note = notes.join('；');
  if (repoExpansionCache.size >= REPO_EXPANSION_MAX) {
    const oldest = [...repoExpansionCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) repoExpansionCache.delete(oldest[0]);
  }
  repoExpansionCache.set(key, { text: expandedText, note, at: Date.now() });
  return { text: expandedText, note };
}

/** 导入入参：text 优先；否则 url 抓取。format 为空/'auto' = 自动识别 */
/**
 * `#914` 导入来源标签：配置没写 `name` 时，用它替代「未命名配置」。
 * URL 导入取主机名（解码 IDN，去掉 `www.`）；粘贴文本没有来源可考，如实说「手动粘贴」。
 */
function importSourceLabel(body: { text?: string; url?: string; sourceName?: string } | undefined): string | undefined {
  // `#920` 文件导入：文件名就是直播源名称（上传端只传 basename）
  const sourceName = typeof body?.sourceName === 'string' ? path.basename(body.sourceName.trim()) : '';
  if (sourceName) return sourceName;
  if (typeof body?.text === 'string' && body.text.trim()) return '手动粘贴的配置';
  const url = String(body?.url ?? '').trim();
  if (!url) return undefined;
  try {
    const host = domainToUnicode(new URL(url).hostname).replace(/^www\./i, '');
    return host || undefined;
  } catch {
    return undefined;
  }
}

/** `#920` 直播源显示名：文件名去扩展名 / URL 主机名优先，避免把整条 URL 当名称 */
function liveSourceName(label: string | undefined, url?: string): string {
  const raw = String(label ?? '').trim();
  if (raw && raw !== '手动粘贴的配置') {
    return path.basename(raw).replace(/\.(?:m3u8?|txt|json)$/i, '') || raw;
  }
  if (url) {
    try {
      const u = new URL(url);
      const base = path.posix.basename(u.pathname).replace(/\.(?:m3u8?|txt|json)$/i, '');
      return base || domainToUnicode(u.hostname).replace(/^www\./i, '') || url;
    } catch {
      return url;
    }
  }
  return '直播源';
}

async function resolveImportInput(
  body: { text?: string; url?: string } | undefined,
  onProgress?: RepoProgress,
): Promise<{ ok: true; text: string; note?: string } | { ok: false; error: string; navCandidates?: string[] }> {
  const text = typeof body?.text === 'string' ? body.text : '';
  if (text.trim()) {
    // 粘贴进来的多仓清单：子地址只能是绝对 http(s)，相对的无法补全
    const exp = await expandTvBoxRepo(text, '', onProgress);
    return exp ? { ok: true, text: exp.text, note: exp.note } : { ok: true, text };
  }
  const url = String(body?.url ?? '').trim();
  if (!url) return { ok: false, error: 'EMPTY_INPUT' };
  const got = await fetchImportText(url);
  if (!got.ok) return got;
  const exp = await expandTvBoxRepo(got.text, url, onProgress);
  if (exp) return { ok: true, text: exp.text, note: exp.note };
  // 单仓也要补相对路径（同一批站点，只是没有子仓这一层）
  const shell = unwrapConfigShell(got.text);
  if (shell.ok && shell.json !== undefined) {
    const fixed = absolutizeConfigJson(shell.json, url);
    if (fixed !== shell.json) return { ok: true, text: JSON.stringify(fixed) };
  }
  return got;
}

registerSourceImportRoutes(app, sourceDeps);
/**
 * `B21` 源订阅地址簿：GET 列表 / PUT 整体替换。
 *
 * ★ 「更新」**不在服务端做静默拉取/写入**：前端拿这里的 url 打开「导入源」，
 * 走同一套抓取 → 预览 → 勾选 → 确认。这样可更新和可新增条目都会出现在预览里，
 * 用户不确认就什么都不写。
 */
app.get('/api/source-subscriptions', async (): Promise<SourceSubscriptionsPayload> => ({ items: sourceSubsStore.list() }));

app.put<{ Body: { items?: unknown } }>('/api/source-subscriptions', async (req, reply) => {
  try {
    return { items: sourceSubsStore.replace(req.body?.items ?? []) } satisfies SourceSubscriptionsPayload;
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

// 批4 C4-8 / Task5：TVBox 路由簇（`routes/tvbox/{subscriptions,cookies,parse,jar-proxy,assets}.ts`）。
// 9 段注册在 `app.ts` 里本来就被其它簇隔开 ⇒ 逐个注册函数，调用点留在原位置，保 printRoutes 顺序。
const tvboxDeps = {
  hub,
  dataDir: DATA_DIR,
  localRoot: TVBOX_LOCAL_ROOT,
  subsStore: tvboxSubsStore,
  activeStore: tvboxActiveStore,
  assets: tvboxAssets,
  packages: tvboxPackages,
  jarRuntime: tvboxJarRuntime,
  sourceLayer,
  liveStore,
  spidersDir: SPIDERS_DIR,
  fetchImportText,
  pruneSpiders,
  markSourcesChanged,
  deleteSourceCascade,
  persistDeleteArtifacts,
};
registerTvboxSubscriptionRoutes(app, tvboxDeps);



const remoteBrowserRoutes = createRemoteBrowserRoutes(app, { dataDir: DATA_DIR });
remoteBrowserRoutes.registerRemoteBrowser();

/**
 * **段评（fixture 先行）** —— 用户 2026-12-08：源库 944 条里 `reviewRule` 为 0，
 * 先用内置 fixture 把「统计 → 气泡 → 详情」链路跑通；真实源到位后走 `/api/sources/:id/review/*`。
 */
app.get('/api/review/fixture/chapter', async (_req, reply) => {
  return reply.header('content-type', 'text/html; charset=utf-8').send(FIXTURE_HTML);
});

app.post('/api/review/fixture/run', async () => ({ ok: true, ...(await runFixture()) }));

app.get('/api/review/fixture/rule', async () => ({ ok: true, rule: FIXTURE_RULE }));

/**
 * `#1079` 源是否声明了某个可选能力函数（`mainJs` 或 `jsLib` 任一）。
 *
 * 段评历史上只认 JS 源（`mainJs`）；但七猫这类**规则源**把公共脚本放 `jsLib`，
 * 规则引擎本来就把 jsLib 注入同一求值作用域（`<js>` 规则可直接调用）。
 * 判据与引擎 `jsSource.sourceHasFunction` 一致，这里为路由做同一份判定。
 *
 * `#1080` 再加一条：**引擎内置补丁**也算（函数收在 `review-patches.ts`，源包升级覆盖 jsLib 也不丢）。
 */
function sourceDeclaresFn(
  raw: { mainJs?: unknown; jsLib?: unknown; bookSourceUrl?: unknown; bookSourceName?: unknown } | undefined,
  fn: string,
): boolean {
  const re = new RegExp(`function\\s+${fn}\\s*\\(`);
  if (re.test(String(raw?.mainJs ?? '')) || re.test(String(raw?.jsLib ?? ''))) return true;
  return hasReviewPatch(
    { bookSourceUrl: String(raw?.bookSourceUrl ?? ''), bookSourceName: String(raw?.bookSourceName ?? '') },
    fn,
  );
}

app.post<{ Params: { id: string }; Body: { url?: string; chapterUrl?: string; title?: string } }>(
  '/api/sources/:id/review/summary',
  async (req, reply) => {
    const sid = String(req.params.id ?? '');
    const url = String(req.body?.chapterUrl ?? req.body?.url ?? '');
    if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: 'BAD_URL' });
    const src = hub.sources.get(sid) as { raw?: unknown } | undefined;
    const raw = (src?.raw ?? {}) as {
      ruleReview?: unknown; mainJs?: string; jsLib?: string;
      bookSourceUrl?: string; bookSourceName?: string;
    };
    /**
     * **JS 源优先**（`#979`）：单文件 JS 源用 `getReviewSummary(chapter, book)`，
     * 结果形状由引擎统一成 `{counts,keys}`；没有该函数的 JS 源再退回规则路（`ruleReview`）。
     * `#1079`：`jsLib` 里声明同名函数也算（七猫=规则源+jsLib）。
     */
    const isJs = sourceDeclaresFn(raw, 'getReviewSummary');
    if (isJs) {
      try {
        const out = await hub.run(
          'reviewSummary',
          sid,
          { action: 'reviewSummary', id: JSON.stringify({ chapterUrl: url, bookUrl: req.body?.url ?? url }) },
        );
        return { ok: true, summary: out };
      } catch (e) {
        return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
      }
    }
    const rules = raw.ruleReview;
    if (!rules) return reply.code(400).send({ error: '该源没有段评规则（ruleReview / getReviewSummary）' });
    try {
      const port = process.env.PORT || '3100';
      /**
       * `#1078` 统计页的取法按上游 `ReadBookActivity`（L2661）：有 `reviewSummaryUrl` 就抓它
       * （相对章节地址解析）；**没有**则退回「引擎正文的原始产物」——
       * 有的聚合站把段评注释塞在渲染后的正文里（`<!--comment ident="…" count="N"-->`），
       * 抓章节 URL 拿不到，只有 `content` 动作按 `wantRaw` 吐的 `rawHtml` 才有。
       */
      const sumRule = String((rules as { reviewSummaryUrl?: string | null }).reviewSummaryUrl ?? '').trim();
      let sumUrl = '';
      if (sumRule) {
        try {
          sumUrl = new URL(sumRule, url).toString();
        } catch {
          sumUrl = '';
        }
      }
      let html = '';
      let base = url;
      if (sumUrl) {
        const r = await fetch(`http://127.0.0.1:${port}/api/proxy?u=${encodeURIComponent(sumUrl)}&sid=${encodeURIComponent(sid)}`);
        if (!r.ok) throw new Error(`取页失败 HTTP ${r.status}`);
        html = await r.text();
        base = sumUrl;
      } else {
        const out = (await hub.run('content', sid, {
          action: 'content',
          id: JSON.stringify({
            chapterUrl: url,
            title: String(req.body?.title ?? ''),
            wantRaw: true,
          }),
        })) as { rawHtml?: string };
        html = String(out?.rawHtml ?? '');
        if (!html) throw new Error('取不到含段评的正文（该源未返回 rawHtml，且没有 reviewSummaryUrl）');
      }
      return { ok: true, ...(await reviewSummaryOf(html, rules as never, base)) };
    } catch (e) {
      return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);

/**
 * **批量正文**（`#979` 收尾）：仅单文件 JS 源（`getContentBatch`）支持；
 * 其它引擎返回 501，调用方据此退回「逐章 content」。
 */
app.post<{
  Params: { id: string };
  Body: { bookUrl?: string; name?: string; chapters?: Array<{ url: string; title?: string; index?: number }> };
}>('/api/sources/:id/content-batch', async (req, reply) => {
  const sid = String(req.params.id ?? '');
  const src = hub.sources.get(sid) as { raw?: unknown } | undefined;
  const raw = (src?.raw ?? {}) as { mainJs?: string };
  if (typeof raw.mainJs !== 'string' || !/function\s+getContentBatch\s*\(/.test(raw.mainJs)) {
    return reply.code(501).send({ error: '该源不支持批量正文（getContentBatch）' });
  }
  try {
    const out = await hub.run('contentBatch', sid, {
      action: 'contentBatch',
      id: JSON.stringify({
        bookUrl: String(req.body?.bookUrl ?? ''),
        name: String(req.body?.name ?? ''),
        chapters: Array.isArray(req.body?.chapters) ? req.body!.chapters : [],
      }),
    });
    return { ok: true, ...(out as unknown as Record<string, unknown>) };
  } catch (e) {
    return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.post<{
  Params: { id: string };
  Body: { chapterUrl?: string; paraIndex?: number; paraData?: string; reviewId?: string; page?: number };
}>('/api/sources/:id/review/replies', async (req, reply) => {
  const sid = String(req.params.id ?? '');
  const src = hub.sources.get(sid) as { raw?: unknown } | undefined;
  const raw = (src?.raw ?? {}) as {
    mainJs?: string; jsLib?: string; bookSourceUrl?: string; bookSourceName?: string;
  };
  if (!sourceDeclaresFn(raw, 'getReviewReplies')) {
    return { ok: true, replies: { items: [] } }; // 可选能力：没有就空，不报错
  }
  try {
    const out = await hub.run('reviewReplies', sid, {
      action: 'reviewReplies',
      id: JSON.stringify({
        chapterUrl: String(req.body?.chapterUrl ?? ''),
        paraIndex: Number(req.body?.paraIndex ?? 1) || 1,
        paraData: String(req.body?.paraData ?? ''),
        reviewId: String(req.body?.reviewId ?? ''),
        page: Number(req.body?.page ?? 1) || 1,
      }),
    });
    return { ok: true, replies: out };
  } catch (e) {
    return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.post<{
  Params: { id: string };
  Body: { url?: string; chapterUrl?: string; paraIndex?: number; paraData?: string; page?: number };
}>(
  '/api/sources/:id/review/detail',
  async (req, reply) => {
    const sid = String(req.params.id ?? '');
    const url = String(req.body?.chapterUrl ?? req.body?.url ?? '');
    if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: 'BAD_URL' });
    const src = hub.sources.get(sid) as { raw?: unknown } | undefined;
    const raw = (src?.raw ?? {}) as {
      ruleReview?: unknown; mainJs?: string; jsLib?: string;
      bookSourceUrl?: string; bookSourceName?: string;
    };
    const isJs = sourceDeclaresFn(raw, 'getReviewDetail');
    if (isJs) {
      try {
        const out = await hub.run(
          'reviewDetail',
          sid,
          {
            action: 'reviewDetail',
            id: JSON.stringify({
              chapterUrl: url,
              paraIndex: Number(req.body?.paraIndex ?? 1) || 1,
              paraData: req.body?.paraData ?? '',
              page: Number(req.body?.page ?? 1) || 1,
            }),
          },
        );
        return { ok: true, detail: out };
      } catch (e) {
        return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
      }
    }
    const rules = raw.ruleReview;
    if (!rules) return reply.code(400).send({ error: '该源没有段评规则（ruleReview / getReviewDetail）' });
    try {
      const paraIndex = Number(req.body?.paraIndex ?? 1) || 1;
      const page = Number(req.body?.page ?? 1) || 1;
      /**
       * `#1077` 详情地址按段落键拼（`{{paraData}}` / `{{paraIndex}}` / `{{page}}`，见 core
       * `reviewDetailUrlOf`）。配了 `reviewDetailUrl` 的源，详情**不在章节页**——此前固定抓
       * 章节 URL，这类源永远拿不到详情；没配则回落章节 URL（老行为不变）。
       */
      const target =
        reviewDetailUrlOf(rules as never, {
          chapterUrl: url,
          key: String(req.body?.paraData ?? ''),
          paraIndex,
          page,
        }) || url;
      const port = process.env.PORT || '3100';
      const r = await fetch(`http://127.0.0.1:${port}/api/proxy?u=${encodeURIComponent(target)}&sid=${encodeURIComponent(sid)}`);
      if (!r.ok) throw new Error(`取页失败 HTTP ${r.status}`);
      const html = await r.text();
      return { ok: true, ...(await reviewDetailOf(html, rules as never, target)) };
    } catch (e) {
      return reply.code(500).send({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);

remoteBrowserRoutes.registerRemoteBrowserStatus();

registerTvboxActivatePreviewRoutes(app, tvboxDeps);

registerTvboxActivateRoutes(app, tvboxDeps);

/** `#920` 预览里的直播清单摘要：facade 只负责识别，频道数/分组数由这里解析补充 */
function livePreviewOf(text: string, base?: { format?: string; name?: string }) {
  const p = parseLivePlaylist(text);
  return {
    format: p.format,
    total: p.total,
    groups: p.groups.length,
    ...(base?.name ? { name: base.name } : {}),
  };
}

// 批4 C4-3：直播 / IPTV 路由簇已拆到 `routes/live.ts`（注册顺序与原位置一致）
registerLiveRoutes(app, { liveStore, liveEpg, epgSourcesStore, liveSourceName });


/**
 * `#891` B2：导入本地蜘蛛文件（`.py` / `.js`，可多选）。
 *
 * 行为：**落盘 → 立刻建源**（没有预览环节）。为什么不做预览：这类文件里没有「可预览的条目」，
 * 能告诉用户的只有「文件名 / 大小 / 归哪个运行时」——落盘后源管理页本来就会显示这些。
 * 返回 `saved`（落盘结果）/ `imported`（建成的源）/ `failed`（逐条原因），前端据此一次说清结果。
 */
/**
 * TVBox 外部解析接口设置（`#891`）。
 *
 * 只存用户自己填的模板；空串 = 关闭。**不内置、不预置任何解析服务**（见 NOTICE）。
 */
registerTvboxCookieRoutes(app, tvboxDeps);

registerTvboxPanLoginRoutes(app, tvboxDeps);

registerTvboxPanCleanupRoutes(app, tvboxDeps);

/**
 * `#947` **转存前清理**（用户实测：夸克只有 10G，播放前必须腾地方）。
 *
 * 为什么放在服务端、放在 `play` 之前：
 *  · 转存动作发生在第三方 spider jar 里（`csp_PanCms` / `csp_WoggSite`），我们**没有机会插进去**；
 *    唯一能做的是「调用 play 之前」先把它上次留下的 `/TV` 清干净；
 *  · 放在服务端 ⇒ Web/桌面/CLI 三个入口都生效，不依赖某个前端是否记得调。
 *
 * 与「播后清理」（`/api/tvbox/pan-cleanup`，前端播放结束调用）的分工：
 *  · 播后：`minAge=30min` + **保留最新一个** ⇒ 保住失败重试/续播窗口；
 *  · 播前：`minAge=5min` + **不保留** ⇒ 只要不是刚转存的那一集，全删，腾空间优先。
 *
 * 只对网盘类 spider（`api` 为 `csp_PanCms` / `csp_WoggSite`）生效；普通源零开销。
 * 60 秒节流：自动连播时每集都会 play，没必要集集都打三家接口。
 */
const PAN_SPIDER_API_RE = /^csp_(PanCms|WoggSite)$/i;
let lastPrePlayCleanupAt = 0;
async function prePlayPanCleanup(sourceId: string): Promise<void> {
  try {
    const raw = hub.sources.get(sourceId)?.raw as Record<string, unknown> | undefined;
    const api = String(raw?.['api'] ?? '').trim();
    if (!PAN_SPIDER_API_RE.test(api)) return;
    const now = Date.now();
    if (now - lastPrePlayCleanupAt < 60_000) return;
    lastPrePlayCleanupAt = now;
    const results = await cleanupPanWorkspaces('all', {
      dataDir: DATA_DIR,
      minAgeMs: 5 * 60_000,
      keepNewest: false,
    });
    /**
     * `#951` **每次都留一行**（哪怕删 0 个）。
     *
     * 理由：之前只在 `deleted>0` 时打日志，导致「播前清理到底有没有跑」在用户机器上**无法取证**
     * （2026-12-04 实测：播前 `/TV` 是空的，删除数 0 ⇒ 一行日志都没有，看起来像没执行）。
     * 现在固定输出「扫描 N / 删除 M」，用户/我都能在 `data/server.log` 里直接确认这一步跑过。
     */
    const summary = results
      .map((r) => `${r.platform}=扫描${r.scanned}/删${r.deleted.length}${r.ok ? '' : '(!' + (r.error ?? '失败') + ')'}`)
      .join(' ');
    app.log.info(`[pan-cleanup] 转存前清理：${summary} · ${sourceId}`);
  } catch (e) {
    // 清理是尽力而为，绝不能让播放因它失败
    app.log.warn(`[pan-cleanup] 转存前清理异常：${e instanceof Error ? e.message : String(e)}`);
  }
}

registerTvboxParseRoutes(app, tvboxDeps);


/**
 * `#954` **ARM 加固包源：自动「丢弃」并提醒**（用户 2026-12-04 拍板：既然不做 ARM native，
 * 就别让这类源留在可用集合里反复失败）。
 *
 * 判据只有一条：错误信息里出现 `ARM 加固包` / `wexguard`（`tvbox-jar-runtime` 的拦截文案）。
 * 动作（都幂等，重复触发不会叠加）：
 *  ① 禁用该源（`enabled:false`）⇒ 不再参与搜索/发现/换源，也不会拖慢体检；
 *  ② 分组追加「ARM不支持」，注释追加 `//arm-only`（与 `//error` 同族，便于筛选与导出时识别）；
 *  ③ 落盘，并把原因写进日志。
 * 不做物理删除：用户可能只是想留着看名字，删了还得重新导入；禁用+标注已足够「丢弃」。
 */
const ARM_ONLY_MARK = '//arm-only:wexguard ARM 加固包（仅 ARM32/ARM64 .so），PC 端无法加载';
function quarantineArmOnlySource(sourceId: string): boolean {
  try {
    const s = hub.sources.get(sourceId);
    if (!s) return false;
    const raw = { ...((s.raw ?? {}) as Record<string, unknown>) };
    const comment = String(raw['bookSourceComment'] ?? '');
    if (comment.includes('arm-only')) return false; // 已标过
    raw['bookSourceComment'] = `${comment ? `${comment} ` : ''}${ARM_ONLY_MARK}`;
    const group = String(raw['bookSourceGroup'] ?? '');
    if (!group.includes('ARM不支持')) raw['bookSourceGroup'] = group ? `${group},ARM不支持` : 'ARM不支持';
    hub.replaceSource(sourceId, raw);
    hub.setSourceState(sourceId, { enabled: false });
    persistSource(sourceId);
    app.log.info(`[arm-only] 已禁用并标注（wexguard ARM 加固包）：${sourceId}`);
    return true;
  } catch (e) {
    app.log.warn(`[arm-only] 标注失败 ${sourceId}：${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

registerTvboxJarProxyRoutes(app, tvboxDeps);

registerTvboxAssetRoutes(app, tvboxDeps);

/**
 * `#1050` **改域名 ⇒ 迁 id**（用户 2026-12-12 需求 ⑤-4：旧域名失效，规则其余都还好，
 * 但改了 `bookSourceUrl` / `sourceUrl` / `apiUrl` 之后 id 还是旧域名）。
 *
 * ## 上游 Legado 怎么处理（`F:\legado`，已核对）
 * · `data/entities/BookSource.kt:27-34`：`@PrimaryKey var bookSourceUrl` —— **URL 本身就是主键**。
 * · `ui/book/source/edit/BookSourceEditViewModel.kt:52-85`：`save()` 里若 `bookSourceUrl` 变了，
 *   先 `SourceHelp.deleteBookSource(旧url)` 再 `insert(新)`；没变则 delete+insert(REPLACE)。
 *   ⇒ **上游不做 id 迁移**，它是「删旧建新」。
 * · `help/source/SourceHelp.kt:81-99`：删源只清源本身 + 源变量/缓存，**不动书架里的书**
 *   ⇒ 书仍指向旧 origin，变成「无源」（用户要手动在书里换源）。
 *
 * ## 本仓为什么能做迁移而不仅是「删旧建新」
 * 本仓的 `id` 只是**路由别名**，真正的身份是 `identity` 列（= URL，唯一索引）。
 * 所以「改 id」是纯搬家：源库一行 + 若干**按 id 寻址**的附属数据。
 * 要搬的清单（漏一项就是静默丢数据）：
 *  1. 源库行（`sources` 表，upsert 新 id → remove 旧 id）；
 *  2. hub 内存表（remove 旧 + import 新，保住开关/名字/顺序）；
 *  3. 源级运行时数据（登录信息/登录头/Cookie/源变量/源级 KV）→ `hub.renameSourceState`；
 *  4. 书架 `books.origin`（= 旧 URL）→ 新 URL，否则书变「无源」；
 *  5. 置顶名单 `source-pins.json`（`ids` + `saved`）；
 *  6. 体检记录（`source-health.json`）；
 *  7. 浏览缓存（`removeSource` 内部已整体失效）。
 *
 * ⚠️ **不静默执行**：调用方必须显式传 `migrateId: true`（前端先弹确认框）。
 * 目标 id 已被别的源占用时**不迁**（两个源合并成一个不是本功能该干的事），返回原因。
 */
async function migrateSourceId(
  oldId: string,
  newId: string,
  raw: unknown,
  /** **改之前**的身份（= 旧域名）。必须由调用方传：进来时 hub 里那条源已经换成新 raw 了 */
  oldIdentity: string,
): Promise<{ migrated: boolean; reason?: string }> {
  if (!oldId || !newId || oldId === newId) return { migrated: false };
  const old = hub.sources.get(oldId);
  if (!old) return { migrated: false, reason: '源不存在（可能已被删除）' };
  if (hub.sources.has(newId)) return { migrated: false, reason: `新 id 已被另一个源占用：${newId}` };
  const newIdentity = String(sourceIdentityOf(raw) ?? '').trim();
  const stored = sourceLayer.raw.get(oldId);
  /**
   * ⚠️ 顺序是有讲究的：调用方在进来之前已经 `replaceSource(旧id, 新raw)` + `persistSource(旧id)`，
   * 所以**旧行此刻已经带着新身份**。若先 upsert 新行，唯一索引必然撞自己（实测报
   * 「源身份冲突：'https://新域名' 已由 id=旧id 占用」）⇒ 必须**先删旧行再写新行**。
   * 删了却写不进去时，用同一份 raw 把旧行原样写回（源不会丢）。
   */
  const holder = sourceLayer.raw.getByIdentity(newIdentity);
  if (holder && holder.id !== oldId) {
    return { migrated: false, reason: `新域名已被另一个源占用（id=${holder.id}）：${newIdentity}` };
  }
  const restoreOldRow = (): void => {
    try {
      sourceLayer.raw.upsert({
        id: oldId,
        identity: newIdentity,
        ...(old.name ? { name: old.name } : {}),
        kind: old.kind,
        raw,
        state: stored?.state ?? old.state,
        ...(stored?.addedAt ? { addedAt: stored.addedAt } : {}),
      });
    } catch {
      /* 写回失败：hub 里还在，下一次保存会重新落库 */
    }
  };
  sourceLayer.raw.remove(oldId);
  // ① 源库：写新行
  try {
    sourceLayer.raw.upsert({
      id: newId,
      identity: newIdentity,
      ...(old.name ? { name: old.name } : {}),
      kind: old.kind,
      raw,
      state: stored?.state ?? old.state,
      ...(stored?.addedAt ? { addedAt: stored.addedAt } : {}),
      updatedAt: Date.now(),
    });
  } catch (e) {
    restoreOldRow();
    return { migrated: false, reason: e instanceof Error ? e.message : String(e) };
  }
  // ② hub：换 id（removeSource 内部会失效浏览缓存）
  hub.removeSource(oldId);
  hub.importSource(raw, {
    id: newId,
    preferred: old.kind,
    state: stored?.state ?? old.state,
    ...(old.name ? { name: old.name } : {}),
  });
  // ③ 源级运行时数据
  await hub.renameSourceState(oldId, newId, sourceStorageKeys(oldId), sourceStorageKeys(newId));
  // ④ 书架 origin（分页扫：用户书架可能上千本）
  if (oldIdentity && newIdentity) {
    try {
      const { store } = await userStoreReady;
      let moved = 0;
      for (let offset = 0; ; offset += 500) {
        const page = await store.listBooks({ limit: 500, offset });
        if (!page.length) break;
        for (const b of page) {
          if (b.origin !== oldIdentity) continue;
          await store.upsertBook({ ...b, origin: newIdentity });
          moved += 1;
        }
        if (page.length < 500) break;
      }
      if (moved) console.log(`[yuedu] 改 id：${moved} 本书的 origin 已跟到新域名`);
    } catch (e) {
      console.warn('[yuedu] 改 id 时书架 origin 迁移失败（书会显示无源，可手动换源）：', e instanceof Error ? e.message : e);
    }
  }
  // ⑤ 置顶名单
  const pinIdx = pinState.ids.indexOf(oldId);
  if (pinIdx >= 0) {
    pinState.ids[pinIdx] = newId;
    if (oldId in pinState.saved) {
      pinState.saved[newId] = pinState.saved[oldId]!;
      delete pinState.saved[oldId];
    }
    savePins();
  }
  // ⑥ 体检记录
  sourceHealthStore.rename(oldId, newId);
  console.log(`[yuedu] 源 id 已随域名迁移：${oldId} → ${newId}`);
  return { migrated: true };
}

/** `#647` **按 id 保存源**（抽成函数，供两条路由共用）—— 同 `removeSourceById` 的理由：
 * 超长 id 走路径会 414/400，用户看到的「保存失败」就是这条。 */
async function replaceSourceById(id: string, raw: unknown, reply: FastifyReply, opts?: { migrateId?: boolean }) {
  try {
    const old = hub.sources.get(id);
    const oldIdentity = old ? String(sourceIdentityOf(old.raw) ?? '').trim() : '';
    const newIdentity = String(sourceIdentityOf(raw) ?? '').trim();
    const r = hub.replaceSource(id, raw);
    persistSource(id); // 编辑落库
    markSourcesChanged('编辑源');
    /**
     * `#1050` 身份字段变了（改域名）且用户确认了迁移 ⇒ 把 id 一起搬过去。
     * 为什么放在 `replaceSource` 之后：先让新 raw **过一遍编译**（编译不过就不该动 id），
     * 再搬家；失败（新 id 被占）时**保留旧 id**（源本身已按新 raw 保存好，功能不受影响）。
     */
    let idChanged: { from: string; to: string } | undefined;
    let idChangeSkipped: string | undefined;
    if (oldIdentity && newIdentity && oldIdentity !== newIdentity && (opts?.migrateId ?? false)) {
      const nextId = deriveId(raw, r.kind);
      const m = await migrateSourceId(id, nextId, raw, oldIdentity);
      if (m.migrated) idChanged = { from: id, to: nextId };
      else idChangeSkipped = m.reason ?? '未迁移';
    }
    // `#507` 等落盘完成再响应：保存按钮返回即代表「已进库」，重启不丢
    await sourceLayer.whenIdle();
    /**
     * `#1019` **保存即体检**：把 lint 结果挂在响应里（附加字段，不改变原有形状）。
     *
     * 为什么在保存时跑：写源的真实循环是「改 → 存 → 跑」，体检若只在单独页面里，
     * 用户永远不会去点。默认只提示不阻断（`severity==='error'` 也不拦保存）——
     * 源是用户的，工具只负责把「静默失效」变成「看得见」。
     * 判据唯一实现在 `packages/core/src/diag/rule-lint.ts`（含 `source-schema.ts`）。
     */
    let findings: unknown = [];
    try {
      findings = lintSource(raw as Record<string, unknown>, sourceKindOf(raw as Record<string, unknown>));
    } catch {
      /* 体检失败不能影响保存本身 */
    }
    const extra = {
      findings,
      // `#1050` 前端据此把地址栏/选中态切到新 id（否则下一次保存还是打到旧 id）
      ...(idChanged ? { idChanged } : {}),
      ...(idChangeSkipped ? { idChangeSkipped } : {}),
    };
    return r && typeof r === 'object' && !Array.isArray(r) ? { ...(r as Record<string, unknown>), ...extra } : { result: r, ...extra };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return reply.code(400).send({ error: msg });
  }
}

registerSourceEditRoutes(app, sourceDeps);
/**
 * 源**置顶 / 置底**（`#166`）+ **多源置顶名单**（`#238`）。
 *
 * ## 为什么用 `customOrder`，不新增字段
 * 上游 `BookSource.customOrder: Int = 0`（`BookSource.kt:46`），且**所有源查询都是
 * `order by customOrder asc`**（`BookSourceDao.kt:27-101`，含 `book_sources_part` 视图）
 * ⇒ 「置顶/置底」= 把它改成**同 kind 里的最小值 −1 / 最大值 +1**。
 * 这是**上游已有的实体**，所以**不需要**往共享契约上加本仓扩展字段
 * （加扩展字段要区分「上游有/本仓有」，能不加就不加）。
 *
 * ## `#238` 为什么必须另存一份「置顶名单」
 * 2026-10-03 用户实测推翻了原实现的两个假设：
 *  ① **允许多个源同时置顶**。前端原判据是「`customOrder` 严格小于其余所有源」
 *     ⇒ 数学上**只可能有一个**满足 ⇒ 点第三个时前两个的箭头就掉回未置顶。
 *  ② **置顶态要跨刷新存活**。原实现的 `orderBeforePin` 是前端内存 `Map`，刷新即丢；
 *     而且「取消置顶要排回原位」这件事服务端**根本算不出来**
 *     （置顶把它覆盖成了 `min−1`，那个数字不含任何原信息）。
 *
 * ⇒ 落一份**有序名单**到 `<DATA_DIR>/source-pins.json`：数组顺序 = 用户的置顶先后，
 *   `saved` 记每个源**置顶前**的 `customOrder` ⇒ 取消时能精确还原。
 *   最后置顶的排在**最顶**（`unshift`），这与用户要求一致，也与 Legado 的
 *   `BookSourceViewModel.topSource`（`minOrder - 1 - index`，越靠前越小）同一套语义。
 *
 * ⚠️ 名单存**独立文件**而**不是**塞进源实体：源实体会跟着导出/导入到处跑（用户的源是共享的），
 *   私有字段污染用户数据；名单是**本机 UI 偏好**，与源内容无关。
 */
interface PinState {
  /** 置顶名单，**索引 0 = 最顶**（最后置顶的在最前） */
  ids: string[];
  /** 置顶前的 `customOrder`，取消置顶时精确还原 */
  saved: Record<string, number>;
}

let pinState: PinState = { ids: [], saved: {} };
/**
 * `#238` 名单落盘：**独立文件 + 同步写**，不进 `hub.storage`。
 *
 * ## 为什么不用 KV（这是实测踩出来的，不是偏好）
 * `createFileKeyValueStore` 是「内存 Map + **300ms 防抖**写文件」（`core/src/store.ts:62-68`）。
 * 探针实测：连续置顶/取消后**直接 kill 进程**，`kv.json` 里**一个键都没有** ——
 * 防抖窗口内的写全丢了，而**同一时刻 `customOrder` 已经写进源文件落盘了**
 * ⇒ 重启后「顺序还是置顶后的样子，但没有任何源被标记为置顶」，
 *   按钮图标全回未置顶，而且用户**再点一次会把它排到最顶而不是取消**（原值也没了）。
 * 这是「数据写了一半」的不可逆损坏，比丢个 UI 偏好严重得多。
 *
 * 置顶是**低频**操作（用户手点），同步写几十字节的 JSON 完全不心疼。
 */
const PINS_FILE = path.join(DATA_DIR, 'source-pins.json');

function loadPins(): PinState {
  try {
    const parsed = JSON.parse(fs.readFileSync(PINS_FILE, 'utf8')) as Partial<PinState>;
    return {
      ids: Array.isArray(parsed.ids) ? parsed.ids.filter((x) => typeof x === 'string') : [],
      saved: parsed.saved && typeof parsed.saved === 'object' ? (parsed.saved as Record<string, number>) : {},
    };
  } catch {
    // 首次运行 / 文件不存在 / 损坏 ⇒ 空名单（置顶是纯 UI 偏好，丢了不该阻断启动）
    return { ids: [], saved: {} };
  }
}

/** 同步落盘（见上：防抖会丢） */
function savePins(): void {
  try {
    fs.mkdirSync(path.dirname(PINS_FILE), { recursive: true });
    // 先写临时文件再 rename：断电/强杀时不会留下半截 JSON（rename 在同卷上是原子的）
    const tmp = `${PINS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(pinState, null, 2), 'utf8');
    fs.renameSync(tmp, PINS_FILE);
  } catch (e) {
    // 落盘失败要让用户看得见：置顶态丢了但顺序已改 = 状态不一致（见上）
    console.error('[yuedu] 置顶名单落盘失败：', e instanceof Error ? e.message : String(e));
  }
}

pinState = loadPins();
// 源可能已被删 ⇒ 名单里的悬空 id 清掉，否则它会一直占着一个排序位
pinState.ids = pinState.ids.filter((id) => hub.sources.has(id));
if (pinState.ids.length) console.log(`[yuedu] 置顶名单：${pinState.ids.length} 个（最顶 = ${pinState.ids[0]}）`);

const isPinned = (id: string): boolean => pinState.ids.includes(id);

/**
 * 按名单重算所有置顶源的 `customOrder`（落盘 + 记忆）。
 *
 * 取值规则（**必须与 `BookSourceDao` 的 `order by customOrder asc` 一致**）：
 *   设非置顶源的最小 `customOrder` 为 `base`（没有非置顶源时取 0），
 *   名单里第 i 个（0 = 最顶）拿 `base - ids.length + i`
 *   ⇒ 最顶那个最小、整组都排在所有非置顶源之前，且组内顺序 = 用户的置顶先后。
 */
async function applyPinOrder(): Promise<void> {
  const orders = hub
    .listSources()
    .map((x) => ({ id: x.id, n: Number((x.raw as Record<string, unknown>)['customOrder'] ?? 0) }))
    .filter((x) => Number.isFinite(x.n));
  const base = Math.min(0, ...orders.filter((x) => !isPinned(x.id)).map((x) => x.n));
  const n = pinState.ids.length;
  for (let i = 0; i < n; i += 1) {
    const id = pinState.ids[i]!;
    const s = hub.sources.get(id);
    if (!s) continue; // 源已删 ⇒ 名单里的它由 cleanupPins 清掉，这里跳过避免复活
    (s.raw as Record<string, unknown>)['customOrder'] = base - n + i;
    persistSource(id);
  }
}

/** 清掉名单里已不存在的源（源被删后不留悬空 id，否则它会一直占着一个排序位） */
function cleanupPins(): void {
  const before = pinState.ids.length;
  pinState.ids = pinState.ids.filter((id) => hub.sources.has(id));
  if (pinState.ids.length !== before) savePins();
}

registerSourceOrderRoutes(app, sourceDeps);

// 删除源（M5 源管理）
const loginRoutes = createLoginRoutes(app, {
  hub,
  dataDir: DATA_DIR,
  cookiesFile: COOKIES_FILE,
  loginInfoFile: LOGIN_INFO_FILE,
  persistSourceCookies,
  batchRunner,
});
loginRoutes.registerLoginWindow();

// ---------------------------------------------------------------------------
// `#482` Web 端内嵌验证窗（Cloudflare / 验证码：不弹独立 Chrome，在 Web 端浮层里过）
// ---------------------------------------------------------------------------
// 通路：服务端那只**常驻会话浏览器**抓 CDP screencast 帧 → SSE 推前端 canvas；
// 前端鼠标/键盘 → `/input` → CDP `Input.*` 回灌；页面判「已清关」→ `phase` 事件 → 前端自动重试。
// 浏览器本身被 `Browser.setWindowBounds` 移到屏幕外（保住有头指纹，用户看不到弹窗）。

const verifyRoutes = createVerifyRoutes(app, { hub, verificationFingerprint, persistSourceCookies });
verifyRoutes.registerVerifyStart();

/**
 * **类CB（2026-10-26）验证清关后把浏览器 Cookie 收进引擎**。
 *
 * 用户实测（Aff）：浮层先显示「已通过验证，正在重试刚才的请求…」然后又回到验证页，
 * 无限循环 + 服务端堆积 8 条永不关闭的 `/api/verify/:id/stream`。
 * 真因：浏览器 profile 里已有放行 Cookie，但引擎的源 CookieStore 仍为空 ⇒ 重试必再被挑战。
 * 这里把「收割 → 合并 → 落盘」三步接上（与 `/login/harvest` 同一条落点）。
 */
/**
 * `#658` 清关时把**浏览器 UA**也收下来：`cf_clearance` 与 UA 绑定，不换 UA 等于白拿 Cookie
 * （实测 138阅读网：jar 里有 clearance、正文仍 403 ⇒ 又被判「需要人工」反复弹窗）。
 */
setVerifyUaSink((sourceId, ua) => {
  if (!sourceId || !ua) return;
  setSessionUa(sourceId, ua); // `#731` 内存 + 落盘（重启后仍与凭据同源）
});

setVerifyCookieSink((sourceId, map) => {
  if (!Object.keys(map).length) return;
  hub.mergeSourceCookies(sourceId, map);
  try {
    persistSourceCookies();
  } catch {
    /* 落盘失败不影响内存态 */
  }
});

/**
 * `#727` `java.getVerificationCode` 收回的 Cookie / UA 落点 —— **与登录/验证窗同一条**：
 * 内存（`hub.mergeSourceCookies`）→ 加密落盘（`persistSourceCookies`）→ UA 走 `sessionUaBySource`
 * （`cf_clearance` 与 UA 绑定，见 `#658`）。后续 `/api/proxy` 与引擎请求读的是同一份。
 */
setVerificationCodeSink((sourceId, map, ua) => {
  if (!sourceId) return;
  if (ua) setSessionUa(sourceId, ua);
  if (!Object.keys(map).length) return;
  hub.mergeSourceCookies(sourceId, map);
  try {
    persistSourceCookies();
  } catch {
    /* 落盘失败不影响内存态 */
  }
});

verifyRoutes.registerVerifyWindow();

loginRoutes.registerLoginBrowserData();

verifyRoutes.registerSessions();

loginRoutes.registerLoginClear();

/**
 * `#647` **按 id 删源**（抽成函数，供「路径版」与「body 版」两条路由共用）。
 *
 * 为什么必须有 body 版：源 id = `bookSourceUrl` 规范化，而**部分源的 `bookSourceUrl` 是长文本**
 * （实测 📚木里聚合：120+ 字符，全是项目说明）⇒ 塞进 `DELETE /api/sources/<id>` 的**路径**
 * 会撞 URL 长度上限 ⇒ 前端收到 **414**（「删除失败 414」）；同一个源点几次都删不掉。
 * 走 body 没有长度问题；路径版保留给短 id 与旧前端。
 */
async function removeSourceById(id: string, reply: FastifyReply) {
  const r = await deleteSourceCascade(id);
  if (!r.ok) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  sourceLayer.persist();
  markSourcesChanged('删除源');
  persistDeleteArtifacts();
  return { removed: id, softDeleted: true, clearedKeys: r.clearedKeys };
}

/**
 * `#919` 删源级联（供单源删除与「切换 TVBox 仓库」批量清理共用）。
 *
 * 只做**内存态 / 源库搬回收站 / 运行时数据清理**，不落盘、不改登录导出文件
 * —— 批量删几百条时逐条写盘会慢一个数量级，调用方在循环结束后统一收尾。
 */
async function deleteSourceCascade(id: string): Promise<{ ok: boolean; clearedKeys: string[] }> {
  /**
   * `#645`/`#651` **删除前先取快照**：`hub.removeSource` 之后 hub 里就没有这个源了。
   * 库里还有整行（正常路径都由 `forget` 从库里取），快照是「刚 import 还没落库就删」时的兜底。
   */
  const before = hub.sources.get(id);
  if (!before) return { ok: false, clearedKeys: [] };
  const snap = { kind: before.kind, name: before.name, raw: before.raw, state: before.state, addedAt: before.addedAt };
  const ok = hub.removeSource(id);
  if (!ok) return { ok: false, clearedKeys: [] };
  // `B6` 体检记录随源删除一起清掉（否则同 id 重新导入会继承旧的 dead 标记）
  sourceHealthStore.remove(id);
  // `#238` 置顶名单里不能留悬空 id（它会一直占着一个排序位，且 applyPinOrder 会跳过它）
  cleanupPins();
  // `#645`/`#651`：整行进回收站（raw 一起存）⇒ 任何源都可恢复，不再分「文件源/用户源」
  sourceLayer.forget(id, snap);
  /**
   * **清理该源的运行时数据**（登录信息 / 登录头 / Cookie / 源变量 / 源级 KV / 源缓存）。
   *
   * 交接文档 §4.8d 缺口 A：旧实现删源只做 `sources.remove(id)`（一句 `map.delete`），
   * 这些数据**全部残留** ⇒ 删源后重新导入同一个源，**旧登录态与变量会「复活」**。
   * 用户 2026-09-25 决策：**删源即清数据**；源本身仍可从回收站恢复，但**数据不还原**。
   *
   * `sourceStorageKeys` 由引擎提供（不让这里拼字符串 —— 前缀漂移会导致「清理看起来执行了、
   * 数据却还在」的静默残留）。
   */
  const cleared = await hub.purgeSourceData(id, sourceStorageKeys(id));
  /**
   * `#668` **一起清掉两处「过闸记忆」**（此前删源只清 Cookie/变量）：
   *  · `sessionUaBySource`：该源过闸那只浏览器的 UA —— 留着会让**重新导入的同 id 源**
   *    带着上一只浏览器的 UA 去请求（`cf_clearance` 早已失效，反而更容易被判定异常）；
   *  · `verificationPopupAt`：弹窗冷却时间戳 —— 留着会让新导入的源 2 分钟内点不开验证窗。
   */
  sessionUaBySource.delete(id);
  verificationPopupAt.delete(id);
  return { ok: true, clearedKeys: cleared };
}

/**
 * 删源后的落盘收尾：UA 文件 + 登录信息/Cookie 全量导出文件。
 *
 * ⚠️ **必须同步刷新这两份「全量导出」文件** —— 登录信息与 Cookie 各有**两条独立落盘路径**：
 *   ① `hub.storage`（`login-info:<id>` / 源 Cookie，走 kv/DB）
 *   ② 这两个 JSON 文件（`exportSourceLoginInfo()` / `exportSourceCookies()` 全量导出），
 *      且**启动时会被载入**（见文件头部的 `if (fs.existsSync(...))`）。
 * 只清 ① 的话，重启后 ② 会把已删源的登录态**载回来** —— 这就是「删源后旧登录态复活」的另一半根因。
 * 清理已在 hub 内存态做过，这里直接按当前内存态重写文件即可。
 */
function persistDeleteArtifacts(): void {
  persistSessionUa(); // `#731` 落盘同步（否则重启后已删源的 UA 又「复活」）
  try {
    fs.mkdirSync(path.dirname(COOKIES_FILE), { recursive: true });
    persistSourceCookies();
    fs.writeFileSync(LOGIN_INFO_FILE, JSON.stringify(hub.exportSourceLoginInfo(), null, 1));
  } catch {
    /* 落盘失败不影响内存态（与其它端点同口径） */
  }
}

registerSourceRemoveRoutes(app, sourceDeps);
/**
 * `#550` **源医生 · 编辑器内联诊断**（无 LLM、纯离线）。
 *
 * 吃**编辑器里未保存的 raw**（不是磁盘版）⇒ 改一个字就能看到规则有没有问题。
 * 判据来自 core 的 lint 表（`#542`，与 `pnpm check:lint` 同一实现），不复制。
 * 返回的 `fix` 是**字节级补丁**（`search`/`replace`，可选 `all`）⇒ 前端一键应用。
 */
app.post<{ Body: { raw?: Record<string, unknown> } }>('/api/doctor/inspect', async (req, reply) => {
  const raw = req.body?.raw;
  if (!raw || typeof raw !== 'object') return reply.code(400).send({ error: 'RAW_REQUIRED' });
  const o = raw as Record<string, unknown>;
  // `#552`：kind 判定收敛到 core 的 `sourceKindOf`（离线巡检共用同一份，防两处漂移）
  const kind = sourceKindOf(o);
  const findings = lintSource(o, kind);
  const counts = { error: 0, warn: 0, info: 0 } as Record<'error' | 'warn' | 'info', number>;
  for (const f of findings) counts[f.severity] += 1;
  return { ok: true, kind, counts, findings };
});

/**
 * `#1041` **工坊「能力缺口」面板**：按「方法 × 源数」聚合全量源的 L131 缺口。
 *
 * 与 `scripts/source-doctor.mts` 读**同一份判据**（core `summarizeJavaGaps` → L131 `missingJavaUsages`），
 * 这里只负责给语料：当前源库的全部源（与 CLI 默认口径一致），`refs` 给全（源 × 字段）⇒ 点一条能定位。
 *
 * ⚠️ 产品输出**不脱敏**：源名/字段路径照实给（用户本地独立使用，信息必须准确）。
 * 与「入库文件脱敏」是两件事，别互相串（见 `docs/ref/privacy-inventory-2026-12-12.md` §8）。
 */
app.get('/api/doctor/java-gaps', async () => {
  const rows = hub.sources.list().map((s) => ({
    id: s.id,
    name: s.name ?? s.id,
    raw: (s.raw ?? {}) as Record<string, unknown>,
  }));
  return { ok: true, ...summarizeJavaGaps(rows) };
});

/* ------------------------------------------------------------------ */
/* `#552` 源医生 v2-F：离线巡检（定时 + 落盘 + 播报出口）                */
/* ------------------------------------------------------------------ */

/**
 * 巡检实例：判据与差分在 core，这里只给它「怎么取全量源」。
 *
 * ⚠️ lint 跑 **raw**（磁盘/导入时的原始 JSON），不是 `rule`（编译后）——
 * lint 判的是**规则写法**（缺括号、零宽字符、语法错），编译会把这些规范化掉，
 * 跑编译后的对象等于「看不到用户实际写了什么」（与 `pnpm check:lint` 同一口径）。
 */
const doctorPatrol = createDoctorPatrol({
  /**
   * `#746` B1：采集（`validateAll` + 全量源清单）默认在**批处理子进程**里做。
   * 结果回主进程后，差分/落盘/播报仍由本进程完成（单写者：子进程不写 `data/**`）。
   * 子进程失败 ⇒ 显式日志 + 回落同进程（巡检是后台任务，宁可慢一轮也不留空窗）。
   */
  collect: async () => {
    if (batchProcessEnabled()) {
      try {
        const t0 = Date.now();
        const rows = (await batchRunner.run('patrol')) as PatrolCollectRow[];
        if (Array.isArray(rows)) {
          if (b2ProcessEnabled()) {
            // B2 摘要模式的**唯一可观测证据**：回传体积与耗时（B1 是整份 raw ≈ 1MB）
            const bytes = Buffer.byteLength(JSON.stringify(rows));
            console.log(`[batch] 巡检摘要回传：${rows.length} 行 · ${Math.round(bytes / 1024)}KB · ${Date.now() - t0}ms`);
          }
          return rows;
        }
      } catch (e) {
        console.warn(`[batch] 源体检测子进程失败，回落主进程：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const v = hub.validateAll();
    const structById = new Map(v.results.map((r) => [r.id, r.issues as ValidationIssue[]]));
    return hub.sources.list().map((s) => ({
      id: s.id,
      kind: s.kind,
      ...(s.name ? { name: s.name } : {}),
      raw: (s.raw ?? {}) as Record<string, unknown>,
      issues: structById.get(s.id) ?? [],
    }));
  },
  dataDir: DATA_DIR,
  log: (m) => console.log(`[doctor] ${m}`),
});

/**
 * **巡检结果出口**（前端轮询用）。
 *
 * `?since=<ms>` = 前端「已消费到哪一轮」的游标 ⇒ 只有 `at > since` 才带 `toast`，
 * 否则同一条播报会每 5 分钟弹一次（这正是「轮询方案」必须解决的唯一问题）。
 * 关掉开关时显式回 `disabled` —— 「没有数据」不能看起来像「坏了」。
 */
app.get<{ Querystring: { since?: string } }>('/api/doctor/patrol', async (req) => {
  const n = Number(req.query.since ?? '');
  return doctorPatrol.view(Number.isFinite(n) && n > 0 ? n : undefined);
});

/** 手动触发一轮（用户不想等下一个间隔；也用于验证巡检本身有没有在工作） */
app.post('/api/doctor/patrol/run', async () => {
  const snap = await doctorPatrol.run();
  if (!snap) return { ok: false, error: 'PATROL_FAILED（看服务端日志）' };
  return { ok: true, ...doctorPatrol.view() };
});

/**
 * `#558` **巡检间隔**（用户：「巡检频率太高，设置页提供接口」）。
 *
 * 只给四档：24h / 3天 / 7天 / 30天，默认 7 天。取回的值里同时带「当前生效」与「选项」，
 * 前端不必自己算 —— 也避免前端硬编码一份档位、后端另一份（两处漂移）。
 */
app.get('/api/doctor/patrol/config', async () => ({
  hours: patrolHours(DATA_DIR),
  options: PATROL_HOUR_OPTIONS,
  defaultHours: PATROL_DEFAULT_HOURS,
  everyMs: doctorPatrol.everyMs(),
  /** 环境变量钉死了就不让改（改了也不生效，说清楚比让人白点一次好） */
  pinned: Number(process.env['YUEDU_DOCTOR_PATROL_EVERY_MS'] ?? '') > 0,
}));

app.post<{ Body: { hours?: number } }>('/api/doctor/patrol/config', async (req, reply) => {
  if (Number(process.env['YUEDU_DOCTOR_PATROL_EVERY_MS'] ?? '') > 0) {
    return reply.code(409).send({
      error: 'PINNED_BY_ENV',
      detail: '巡检间隔被环境变量 YUEDU_DOCTOR_PATROL_EVERY_MS 钉住了，改设置不会生效',
    });
  }
  const hours = Number(req.body?.hours);
  const w = setPatrolHours(DATA_DIR, hours);
  if (!w.ok) return reply.code(400).send({ error: 'BAD_HOURS', detail: w.error });
  const ms = doctorPatrol.setEveryMs(hours * 3_600_000);
  return { ok: true, hours, options: PATROL_HOUR_OPTIONS, everyMs: ms };
});

registerSourceVariableRoutes(app, sourceDeps);
// `#692` Body 新增 `checkSearch` / `checkDiscovery`（二选一，一次只跑一条链）与 `explorePick`（指定发现分类）。
type VerifyBody = {
  keyword?: string;
  checkDomain?: boolean;
  checkContent?: boolean;
  markOnError?: boolean;
  checkDiscoveryDeep?: boolean;
  checkSearch?: boolean;
  checkDiscovery?: boolean;
  explorePick?: { key: string; value: string; name?: string };
};

/**
 * `#695` 请求体 → `hub.verifySource` 选项（**一次性接口与流式接口共用一份映射**）。
 *
 * 抽出来的理由：两处如果各写一份，迟早出现「流式那版忘了透传 `explorePick.name`」这种
 * 只在某一个入口才看的 bug（`#694` 的 name 就是后补的）。
 */
function verifyOptsFromBody(body: VerifyBody | undefined): Parameters<EngineHub['verifySource']>[1] {
  const b = body ?? {};
  return {
    keyword: b.keyword,
    checkDomain: b.checkDomain,
    checkContent: b.checkContent,
    markOnError: b.markOnError,
    checkDiscoveryDeep: b.checkDiscoveryDeep,
    /**
     * `#692` 规则工坊「全链试跑」的三个开关：
     *  · `checkSearch` / `checkDiscovery` 二选一 —— 搜索全链不跑发现、发现全链不跑搜索
     *    （旧接口两者默认都开，一次请求打两条链，工坊里看不出到底哪条挂了）；
     *  · `explorePick` 指定要跑的发现分类（点哪个胶囊跑哪条）。
     */
    ...(typeof b.checkSearch === 'boolean' ? { checkSearch: b.checkSearch } : {}),
    ...(typeof b.checkDiscovery === 'boolean' ? { checkDiscovery: b.checkDiscovery } : {}),
    ...(b.explorePick && typeof b.explorePick.key === 'string' && typeof b.explorePick.value === 'string'
      /**
       * `#694` `name` 透传：工坊时间轴要显示「分类「热血」」，而不是被截断的分类 URL。
       * 只验 `key`/`value` 是字符串，`name` 可选（缺了后端退回「（指定）」）。
       */
      ? {
          explorePick: {
            key: b.explorePick.key,
            value: b.explorePick.value,
            ...(typeof b.explorePick.name === 'string' ? { name: b.explorePick.name } : {}),
          },
        }
      : {}),
  };
}

app.post<{
  Params: { id: string };
  Body: VerifyBody;
}>(
  '/api/sources/:id/verify',
  async (req, reply) => {
    try {
      const r = await hub.verifySource(req.params.id, verifyOptsFromBody(req.body));
      if (req.body?.markOnError) persistSource(req.params.id); // 打标/清标都落盘
      // `#954` 体检/校验撞上 ARM 加固包 ⇒ 同样自动禁用 + 标注（与 /api/run 一致）
      if (!r.ok && /ARM 加固包|wexguard/i.test(String(r.message ?? ''))) quarantineArmOnlySource(req.params.id);
      /**
       * `#947` **单条「检验」= 单条体检**（用户口径）。旧实现只回报 outcome，不落健康表 ⇒
       * 列表里的五态/质量分不动，用户以为「检验」和「体检」是两码事。
       * 这里与体检任务走**同一个** `sourceHealthStore.apply`，结果一致。
       */
      const health = sourceHealthStore.apply(req.params.id, r);
      return { ...r, health } satisfies VerifyOutcome;
    } catch (e) {
      return reply.code(404).send({ error: String(e instanceof Error ? e.message : e) });
    }
  },
);

/**
 * `#695` **流式校验**（全链试跑逐段返回）。
 *
 * 为什么要有它：发现全链实测 10~21s，一次性接口在这段时间里前端只知道「正在跑…」，
 * 用户完全看不出卡在哪一段（`#692`/`#693` 的时间轴是跑完才一次性出现的）。
 * 这里把 `verifySource` 的 `onStage` 回调转成 SSE 帧，前端边跑边渲染。
 *
 * 帧格式（与 `/api/run/stream` 同一套纪律，见那里的长注释）：
 *   `event: log`   → `{ at, msg, level? }`（`#696` 调试信息流，逐行，对齐 Legado `Debug.log`）
 *   `event: stage` → `{ stage, ...VerifyStage }`（每段一帧，顺序即执行顺序）
 *   `event: done`  → 完整 `VerifyOutcome`（末帧必须 `end(frame)`，否则 Windows 下会丢）
 */
app.post<{
  Params: { id: string };
  Body: VerifyBody;
}>('/api/sources/:id/verify/stream', async (req, reply) => {
  const res = reply.raw;
  reply.hijack();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  res.socket?.setNoDelay?.(true);
  const send = (event: string, data: unknown): void => {
    if (res.writableEnded) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    if (event === 'done' || event === 'error') {
      res.end(frame);
      return;
    }
    // 配对 cork/uncork：只 write 会被攒批，单调 uncork 会补 0 长度块（客户端提前 EOF）
    res.cork();
    res.write(frame);
    res.uncork();
  };
  /**
   * `#697` 客户端断开（换源/关页/中途取消）⇒ **两层都要停**：
   *  ① 不再往已关闭的 socket 写帧（`aborted`）；
   *  ② `ac.abort()` 把中断信号透传到 `hub.verifySource` → 每次 `run` → `ctx.signal`
   *     ⇒ 在途的抓取/渲染立即停止（`#480` 机制）。
   * 旧实现只有第 ① 层：界面上的「正在跑」停了，引擎却在后台把整条链跑完，
   * 白占流量槽与域名并发（用户实测「切了源，日志里还在跑上一个源的请求」）。
   */
  const ac = new AbortController();
  let aborted = false;
  res.on('close', () => {
    if (res.writableEnded) return;
    aborted = true;
    ac.abort();
  });
  try {
    const outcome = await hub.verifySource(req.params.id, {
      ...verifyOptsFromBody(req.body),
      onStage: (stage, stageResult) => {
        if (aborted) return;
        send('stage', { stage, ...stageResult } satisfies VerifyStage & { stage: string });
      },
      /**
       * `#696` 调试信息流：引擎/门面每写一条回执就推一帧（`event: log`）。
       * 前端按 `at` 自己算 `[mm:ss.mmm]` —— 时间戳在**服务端**打，比前端收到时刻更接近真实间隔。
       */
      onLog: (line) => {
        if (aborted) return;
        send('log', line satisfies VerifyLogLine);
      },
      signal: ac.signal,
    });
    if (req.body?.markOnError) persistSource(req.params.id);
    send('done', outcome);
  } catch (e) {
    send('error', { message: String(e instanceof Error ? e.message : e) });
  }
});
/**
 * `#200` 批量校验的**异步任务队列**（参考设置第 5 条：「批量任务必须异步队列，
 * **不占用前端 HTTP 线程**」）。
 *
 * 语义三条：
 *  ① 所有批量校验**串行**（同一时刻只跑一个）—— 批量本身就是「后台」，
 *     再并发叠加只会把出口 IP 打得更凶；
 *  ② `wait=0` ⇒ **立即**返回 `jobId`，前端轮询 `/api/sources/verify-jobs/:id`，
 *     不再让一个 HTTP 连接挂着等几分钟（旧实现就是挂着的）；
 *  ③ 不传 `wait` 时保持**旧行为**（同步等结果），避免破坏既有前端调用。
 */
interface VerifyJob {
  id: string;
  total: number;
  done: number;
  state: 'queued' | 'running' | 'done' | 'error';
  results: unknown[];
  error?: string;
  startedAt: number;
  endedAt?: number;
}
/**
 * `startBrowser*`（Legado 浏览器 API）必须由**主进程**执行：批处理子进程不注入
 * `webRenderer` / `verificationCode` / Cookie 收割（见 batch-child.ts 头注），
 * 规则里写 `startBrowserAwait(...)` 的源在子进程里只会被误判成 NETWORK。
 *
 * 判据用源 raw 的全文扫描（与 Legado 规则「任意位置出现即生效」同语义），
 * 只匹配 `startBrowser` 家族，不扩大到 webView —— 后者有静态回退，不强制上浏览器。
 */
function isBrowserOnlySource(raw: unknown): boolean {
  try {
    return /startBrowser\w*\s*\(/.test(JSON.stringify(raw ?? ''));
  } catch {
    return false;
  }
}
const verifyJobs = new Map<string, VerifyJob>();
/** 串行队列尾（保证同一时刻只有一个批量任务在跑） */
let verifyQueueTail: Promise<void> = Promise.resolve();
let verifyJobSeq = 0;

function enqueueVerifyJob(
  ids: string[],
  opts: { keyword?: string; concurrency?: number; markOnError?: boolean; checkDiscoveryDeep?: boolean },
): VerifyJob {
  const job: VerifyJob = {
    id: `v${Date.now().toString(36)}${(verifyJobSeq++).toString(36)}`,
    total: ids.length,
    done: 0,
    state: 'queued',
    results: [],
    startedAt: Date.now(),
  };
  verifyJobs.set(job.id, job);
  // 只保留最近 20 个任务，防止内存无限增长
  if (verifyJobs.size > 20) {
    for (const k of verifyJobs.keys()) {
      if (verifyJobs.size <= 20) break;
      if (k !== job.id) verifyJobs.delete(k);
    }
  }
  verifyQueueTail = verifyQueueTail.then(async () => {
    job.state = 'running';
    try {
      /**
       * `#746` B1：批量在线校验默认进子进程（它会跑源 JS + 同步 HTTP，正是主线程被按死的主因）。
       * · 子进程**只读**源库；`markOnError` 的打标在子进程内存里算，回来通过 `changed`
       *   （只含 `bookSourceComment` / `bookSourceGroup` 两字段）由**主进程**回放到自己的源表并落盘；
       * · 子进程崩溃/超时 ⇒ 本任务置 `error`（**不**自动回落主进程 —— 回落等于把同样的重活再打一遍，
       *   用户会看到双倍等待且仍无结果；下一次任务会自动重启子进程）。
       */
      /**
       * `startBrowser*` 源分流到主进程（Chromium 只在主进程有）：
       * 子进程负责其余源；浏览器源串行（concurrency=1），避免一次弹多个浏览器窗口。
       * 结果仍按「子进程 + 主进程」合并回同一个 job，前端不需要区分。
       */
      const srcById = new Map(hub.listSources().map((s) => [s.id, s] as const));
      const browserIds = ids.filter((id) => isBrowserOnlySource(srcById.get(id)?.raw));
      const browserSet = new Set(browserIds);
      const childIds = ids.filter((id) => !browserSet.has(id));
      if (browserIds.length) {
        console.log(`[verify-job] ${job.id} 浏览器源 ${browserIds.length} 个转主进程（子进程 ${childIds.length} 个）`);
      }
      /**
       * **任务级超时**与「单源 60s」是两层预算，不能都用固定值：
       * 子进程串行跑 N 个源（并发 = min(payload, 子进程自适应：B2 关时上限 2）），
       * 固定 300s 在 ≥8 源时必然 SIGKILL 整批 —— 实测 18 源 303s 被杀，
       * 连已转主进程的浏览器源结果也一起丢弃（job 只保留合并后的最终结果）。
       * 按实际派发并发折算：每源 120s（60s 行动预算 + 外链脚本 HEAD/GET 与重试余量，
       * 实测慢源单源 71~177s）+ 120s 装载余量。
       */
      const childConc = Math.max(1, Math.min(opts.concurrency ?? 3, b2ProcessEnabled() ? 4 : 2));
      const childTimeoutMs = Math.max(300_000, Math.ceil(childIds.length / childConc) * 120_000 + 120_000);
      let results: Array<{ id: string; outcome: unknown }>;
      if (batchProcessEnabled()) {
        const out = childIds.length
          ? ((await batchRunner.verify({
              ids: childIds,
              opts: { keyword: opts.keyword, concurrency: opts.concurrency, markOnError: opts.markOnError },
            }, childTimeoutMs)) as { results: Array<{ id: string; outcome: unknown }>; changed: Array<{ id: string; comment?: string; group?: string }> })
          : { results: [] as Array<{ id: string; outcome: unknown }>, changed: [] as Array<{ id: string; comment?: string; group?: string }> };
        for (const m of out.changed ?? []) {
          const s = hub.sources.list().find((x) => x.id === m.id);
          if (!s) continue;
          const raw = { ...((s.raw ?? {}) as Record<string, unknown>) };
          if (m.comment !== undefined) raw['bookSourceComment'] = m.comment;
          if (m.group !== undefined) raw['bookSourceGroup'] = m.group;
          try {
            hub.replaceSource(m.id, raw);
          } catch {
            /* 回放失败保留主进程原 raw（与同进程打标失败同一口径） */
          }
        }
        results = out.results;
      } else {
        results = await hub.verifySources(ids, {
          keyword: opts.keyword,
          concurrency: opts.concurrency,
          markOnError: opts.markOnError,
        });
      }
      if (batchProcessEnabled() && browserIds.length) {
        const mainOut = await hub.verifySources(browserIds, {
          keyword: opts.keyword,
          concurrency: 1,
          markOnError: opts.markOnError,
        });
        results = [...results, ...mainOut];
      }
      job.results = results;
      job.done = results.length;
      job.state = 'done';
      if (opts.markOnError) for (const r of results) persistSource(r.id); // 打标/清标都落盘
    } catch (e) {
      job.state = 'error';
      job.error = String(e instanceof Error ? e.message : e);
      console.error(`[verify-job] ${job.id} 失败：${job.error}`);
    } finally {
      job.endedAt = Date.now();
    }
  });
  return job;
}

// 批量在线校验（单批≤200；`ids` 可显式指定要校验的源；limit 控制抽样数量；markOnError=true 失败源自动写 //error 注释+分组标记并落盘）
// `wait=0` ⇒ 异步：立即返回 jobId，用 /api/sources/verify-jobs/:id 轮询（不占 HTTP 线程）
app.post<{
  Querystring: { wait?: string };
  Body: { ids?: string[]; limit?: number; concurrency?: number; keyword?: string; kind?: string; markOnError?: boolean; checkDiscoveryDeep?: boolean };
}>('/api/sources/verify-batch', async (req) => {
  const { ids: explicitIds, limit = 20, concurrency = 3, keyword, kind, markOnError, checkDiscoveryDeep } = req.body ?? {};
  // `#800` 显式 ids：按调用方给的顺序校验（用于「只测这批图片源 / 这批浏览器源」），
  // 不做 dead 跳过（显式点名就是要结果），仍限 200 个防止误传全库。
  const enabledIds = new Set(hub.listSources({ kind, enabled: true }).map((s) => s.id));
  // `B6`：`dead` 且未过跳过期 ⇒ 不再参与体检（3 天后自动回来；`includeDead` 不开放下不给口子）
  const now = Date.now();
  const ids = Array.isArray(explicitIds) && explicitIds.length
    ? explicitIds.filter((id): id is string => typeof id === 'string' && enabledIds.has(id)).slice(0, 200)
    : hub.listSources({ kind, enabled: true })
        .filter((s) => !isSourceHealthDeadActive(sourceHealthStore.get(s.id), now))
        .slice(0, Math.min(200, Math.max(1, limit)))
        .map((s) => s.id);
  if (req.query?.wait === '0') {
    const job = enqueueVerifyJob(ids, { keyword, concurrency, markOnError, checkDiscoveryDeep });
    return { total: ids.length, jobId: job.id, async: true };
  }
  const job = enqueueVerifyJob(ids, { keyword, concurrency, markOnError, checkDiscoveryDeep });
  await verifyQueueTail;
  return { total: ids.length, jobId: job.id, results: job.results, ...(job.error ? { error: job.error } : {}) };
});

/* ------------------------------------------------------------------ `B6` 书源体检 */

/**
 * `B6` **体检任务**（与 `#200` 批量校验共用串行队列，避免两条任务同时把出口 IP 打爆）。
 *
 * 与旧批量校验的关键差异：
 *  ① **可中止**：`abort` 后不再取新条目，在途请求随 `signal` 立即停；**已完成条目保留**；
 *  ② **逐条落结果**：每完成一条立刻算五态/质量分并写 `source-health.json`（中止也不丢）；
 *  ③ **跳过 `dead`**：仍在 3 天跳过期的源默认不进任务，过期后自动回到候选。
 */
/**
 * 体检任务的**内部**结构（带 `AbortController` / `startedAt` ⇒ 不能直接下发给前端）。
 * 对外投影见 `publicHealthJob`，形状是契约层的 `HealthJob`。
 */
interface HealthJobInternal {
  id: string;
  total: number;
  done: number;
  state: 'queued' | 'running' | 'done' | 'cancelled' | 'error';
  results: Array<{ id: string; health: SourceHealth }>;
  error?: string;
  startedAt: number;
  endedAt?: number;
  ac: AbortController;
}
const healthJobs = new Map<string, HealthJobInternal>();
let healthJobSeq = 0;

function enqueueHealthJob(
  ids: string[],
  opts: { keyword?: string; concurrency?: number },
): HealthJobInternal {
  const job: HealthJobInternal = {
    id: `h${Date.now().toString(36)}${(healthJobSeq++).toString(36)}`,
    total: ids.length,
    done: 0,
    state: 'queued',
    results: [],
    startedAt: Date.now(),
    ac: new AbortController(),
  };
  healthJobs.set(job.id, job);
  if (healthJobs.size > 20) {
    for (const k of healthJobs.keys()) {
      if (healthJobs.size <= 20) break;
      // 只清理已结束的任务（正在跑的不动）
      if (k !== job.id && healthJobs.get(k)?.state !== 'running' && healthJobs.get(k)?.state !== 'queued') {
        healthJobs.delete(k);
      }
    }
  }
  const concurrency = Math.max(1, Math.min(6, opts.concurrency ?? 3));
  verifyQueueTail = verifyQueueTail.then(async () => {
    // `#952` 排队期间被取消 ⇒ 直接结束（旧实现要等队首，UI 上像「点了没反应」）
    if (job.state === 'cancelled' || job.ac.signal.aborted) {
      job.state = 'cancelled';
      job.endedAt = Date.now();
      return;
    }
    job.state = 'running';
    try {
      /**
       * `#952` **体检也走批处理子进程**（用户实测：点体检 86s 仍「排队中 0/3」，
       * 同时 `[stall]` 一直报 `sync-http t=67s` / `l1-eval t=30s`）。
       *
       * 真因：旧实现在**主进程**跑 `hub.verifySource`，而源 JS 的 `java.ajax` 是**同步 curl**
       * （`#887` 同类）——一条 20s 的同步请求就把事件循环按死，3 个 worker 全推不动，
       * UI 0 进度，`cancel` 请求也进不来。`/api/sources/verify-batch` 早为此外包了子进程
       * （`#746` B1），体检这条链路漏了。
       *
       * 现在按 `chunk = concurrency` 分批交给 `batchRunner.verify`：主进程只做外呼与写库，
       * 每批完成即更新 `done`（UI 有进度），取消在批间生效。
       */
      const useChild = batchProcessEnabled();
      const chunkSize = Math.max(1, concurrency);
      /**
       * `#953` **完成一个回一个**：子进程每跑完一条就推 `item`，这里立刻写健康表并 `done++`，
       * 不再等整批返回（用户要求，也是 20 条体检长时间 0 进度的观感问题）。
       * `applied` 去重：批结束时子进程还会回整批结果，已应用的跳过。
       */
      const applied = new Set<string>();
      const applyOne = (item: unknown): void => {
        const it = item as { id?: string; outcome?: unknown } | null;
        if (!it?.id || applied.has(it.id) || !it.outcome) return;
        applied.add(it.id);
        job.results.push({ id: it.id, health: sourceHealthStore.apply(it.id, it.outcome as never) });
        job.done += 1;
        // 展示序：按 ids 原序插位（避免「完成顺序」看起来乱）
        const order = new Map(ids.map((x, idx) => [x, idx]));
        job.results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      };
      for (let i = 0; i < ids.length; i += chunkSize) {
        // `job.state` 在本函数里被收窄成 'running'，取消是路由从外部改的 ⇒ 这里按字符串比较
        if ((job.state as string) === 'cancelled' || job.ac.signal.aborted) break;
        const chunk = ids.slice(i, i + chunkSize);
        let out: Array<{ id: string; outcome: unknown }> = [];
        if (useChild) {
          try {
            const r = (await batchRunner.verify(
              { ids: chunk, opts: { ...(opts.keyword ? { keyword: opts.keyword } : {}), concurrency: chunk.length } },
              10 * 60_000,
              (item) => applyOne(item),
            )) as { results: Array<{ id: string; outcome: unknown }>; changed?: Array<{ id: string; comment?: string; group?: string }> };
            out = r.results ?? [];
            // 打标在子进程内存里算，主进程按 `changed` 回放并落盘（与 verify-batch 同一口径）
            for (const m of r.changed ?? []) {
              const hit = hub.sources.list().find((x) => x.id === m.id);
              if (!hit) continue;
              const raw = { ...((hit.raw ?? {}) as Record<string, unknown>) };
              if (m.comment !== undefined) raw['bookSourceComment'] = m.comment;
              if (m.group !== undefined) raw['bookSourceGroup'] = m.group;
              try { hub.replaceSource(m.id, raw); } catch { /* 回放失败保留主进程原 raw */ }
            }
          } catch (e) {
            console.warn(`[health-job] ${job.id} 子进程批次失败，回退主进程：${e instanceof Error ? e.message : String(e)}`);
            out = [];
          }
        }
        if (!out.length) {
          out = await Promise.all(
            chunk.map(async (id) => {
              try {
                const outcome = await hub.verifySource(id, {
                  ...(opts.keyword ? { keyword: opts.keyword } : {}),
                  signal: job.ac.signal,
                });
                return { id, outcome };
              } catch (e) {
                if (job.ac.signal.aborted) return { id, outcome: null as unknown };
                return { id, outcome: { ok: false, message: String(e instanceof Error ? e.message : e), respondTime: 0, stages: {} } };
              }
            }),
          );
        }
        for (const r of out) {
          if (!r.outcome) continue; // 中止产生的空结果不计入
          applyOne(r); // 已由 item 流应用过的会被 `applied` 挡掉
        }
      }
      /**
       * `#946` **结果按「传入顺序」排**，不是按完成顺序。
       *
       * 用户看体检列表时希望它和源列表顺序一致（「不是按源列表顺序体检的么？」）。
       * 并发 3 个 worker 必然乱序完成；这里在收尾时按 `ids` 的原序重排，
       * 让「体检顺序」这件事对用户是**确定的**（跑的顺序仍是并发，展示顺序是列表序）。
       */
      const order = new Map(ids.map((id, i) => [id, i]));
      job.results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      job.state = job.ac.signal.aborted ? 'cancelled' : 'done';
    } catch (e) {
      job.state = 'error';
      job.error = String(e instanceof Error ? e.message : e);
      console.error(`[health-job] ${job.id} 失败：${job.error}`);
    } finally {
      job.endedAt = Date.now();
    }
  });
  return job;
}

function publicHealthJob(job: HealthJobInternal): HealthJob {
  return {
    id: job.id,
    state: job.state,
    total: job.total,
    done: job.done,
    elapsedMs: (job.endedAt ?? Date.now()) - job.startedAt,
    ...(job.error ? { error: job.error } : {}),
    // 中止后也返回已完成条目（「中止后已完成的条目结果要保留」）
    results: job.results,
  };
}

/**
 * 启动体检。`dead` 源默认跳过（3 天跳过期内）；候选按**轮转**抽取（`#1069`）：
 * ①最久没体检的优先（`checkedAt` 升序，从未体检 = 0）→ ②同久按有效质量分升序（差的先查）
 * → ③按 id 兜底。`ids` 显式给定也走同一过滤（除 `includeDead=true`）。
 */
app.post<{
  Body: HealthCheckOpts;
}>('/api/sources/health/check', async (req): Promise<HealthCheckStartResult> => {
  const b = req.body ?? {};
  const now = Date.now();
  const explicit = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string' && !!x) : null;
  let pool = hub.listSources({ kind: b.kind, enabled: true });
  if (explicit) {
    const wanted = new Set(explicit);
    pool = pool.filter((s) => wanted.has(s.id));
  }
  if (!b.includeDead) pool = pool.filter((s) => !isSourceHealthDeadActive(sourceHealthStore.get(s.id), now));
  /**
   * `#1069` **轮转**抽样：`checkedAt` 升序优先于质量分（判据与单测在 `health-pick.ts`）。
   *
   * 只按质量分排（旧口径）的副作用：刚被判 34 分的源每轮都排在队首 ⇒ 抽样永远卡在同一批坏源，
   * 后面几百个源永远轮不到（用户实测「前几条总是它们」）。轮转后本轮查过的 `checkedAt` 变新，
   * 下一轮自然轮到别人，一圈走完再回来。
   */
  const limit = Math.max(1, Math.min(200, b.limit ?? 20));
  const ids = pickHealthTargets(pool, (id) => sourceHealthStore.get(id), now, limit).map((s) => s.id);
  const job = enqueueHealthJob(ids, { keyword: b.keyword, concurrency: b.concurrency });
  return { jobId: job.id, total: ids.length, ids };
});

registerSourceHealthRoutes(app, sourceDeps);
registerSourceExportRoute(app, sourceDeps);

/* ---------------- `#208` 源分享（直链上传 + 分享口令） ---------------- */

/**
 * 直链上传规则的落盘文件。
 * 可用 `YUEDU_SHARE_DL_FILE` 覆盖 —— 临时实例做冒烟时不该动用户那份配置（见协作要点里的
 * 「3000 归用户实际使用」）。
 */
const SHARE_DL_FILE = process.env.YUEDU_SHARE_DL_FILE ?? path.join(DATA_DIR, 'direct-link-upload.json');
const shareDlConfig = new DirectLinkUploadConfig(SHARE_DL_FILE);

const shareRoutes = createShareRoutes(app, { shareDlConfig });
shareRoutes.registerShare();

registerSourceShareRoutes(app, sourceDeps);

/* ---------------- `#208` WebDAV 同步 ---------------- */

/**
 * WebDAV 配置落盘文件。
 * 可用 `YUEDU_WEBDAV_FILE` 覆盖 —— 临时实例做冒烟时不该动用户那份配置（见协作要点里的
 * 「3000 归用户实际使用」）。
 */
const WEBDAV_FILE = process.env.YUEDU_WEBDAV_FILE ?? path.join(DATA_DIR, 'webdav.json');
const webdavConfig = new WebDavConfigStore(WEBDAV_FILE);

const webdavRoutes = createWebdavRoutes(app, {
  webdavConfig, userStoreOr503, loadNetworkProxyConfig, saveNetworkProxyConfig,
});
webdavRoutes.registerNetworkProxy();

webdavRoutes.registerWebdav();

const backupRoutes = createBackupRoutes(app, {
  hub, sourceLayer, liveStore, ttsStore, webdavConfig, userStoreOr503, markSourcesChanged,
  persistSourceCookies,
});
backupRoutes.registerWebdavBackup();

backupRoutes.registerBackupOptions();



backupRoutes.registerBackupFiles();

/** 按魔数识别图片类型（解密后的图片上游常给 application/octet-stream） */
function sniffImageType(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  // ISO-BMFF（`ftyp`）**不等于 AVIF**：mp4 / m4a / mov 同样是 ftyp 开头，
  // 按 ftyp 一律当 avif 会把「上游 octet-stream 的音频」改写成 image/avif
  // （实测 🔊书音M：m4a 经代理后 Content-Type=image/avif）。
  // 只有 brand 明确是 avif/avis 才认。
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8] ?? 0, b[9] ?? 0, b[10] ?? 0, b[11] ?? 0).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  return null;
}

/**
 * 代理取图用的**源侧请求头**（2026-09-23 新增，用户实测 ②）。
 *
 * 为什么必需：防盗链图站只认「站点自己的 Referer/UA」。实测 📷🔞学姐吧：
 * 同一张封面 URL —— 带 `Referer: https://<host>` → **200 / 61394 字节**；
 * 不带（＝浏览器直连本应用页面时的 Referer）→ **404 text/html**。
 * 前端此前封面用**裸 URL** 直连 → 一律 404 → 被 `@error` 隐藏 → 表现成「无封面」。
 *
 * 合并顺序对齐引擎侧 `makeEnv` 的 `getSourceHeaders`（同一语义，防两处漂移）：
 *   ① 源 `header` 规则（**只处理静态 JSON**；脚本型交给引擎那条路，这里跳过并留痕）
 *   ② 登录头（`source.putLoginHeader` 持久化的 JSON）——**覆盖** ① 的同名项
 *   ③ 源 Cookie（`Cookie` 头）
 * `Referer` 若最后由调用方显式给（`?r=`）则以它为准（前端知道更精确的来源页）。
 */
async function sourceProxyHeaders(sid?: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!sid || !hub.sources.has(sid)) return out;
  const rawHeader = (hub.sources.get(sid)?.raw as Record<string, unknown> | undefined)?.['header'];
  if (typeof rawHeader === 'string' && rawHeader.trim()) {
    const t = rawHeader.trim();
    if (isScriptSourceHeader(t)) {
      if (!warnedScriptHeader.has(sid)) {
        warnedScriptHeader.add(sid);
        console.warn(`[proxy] 源 ${sid} 的 header 是脚本型 —— 取图代理只支持静态 JSON header，本次不带源头`);
      }
    } else {
      // `#467`：与两引擎同一份静态解析（core 唯一实现）；解析不出就少带头，不发错头
      const parsed = parseStaticSourceHeader(t);
      if (parsed) Object.assign(out, parsed);
    }
  }
  try {
    const lh = await hub.loadSourceLoginHeader(sid);
    if (lh) {
      const o = JSON.parse(lh) as Record<string, unknown>;
      for (const [k, v] of Object.entries(o ?? {})) if (v != null) out[k] = String(v);
    }
  } catch {
    /* 登录头解析失败忽略 */
  }
  try {
    const ck = hub.getSourceCookies(sid);
    if (ck && !Object.keys(out).some((k) => k.toLowerCase() === 'cookie')) out['Cookie'] = ck;
  } catch {
    /* ignore */
  }
  return out;
}

/**
 * `#731` **验证会话与引擎请求的 UA 同源**（断点 2）。
 *
 * 取值顺序与引擎实际行为对齐：
 *   ① `sessionUaBySource`（`#658` 过闸后覆盖写入的那一条）—— 这才是引擎**现在**在用的 UA；
 *   ② 源静态 header 的 `User-Agent` / `Accept-Language`；
 *   ③ 都没有 ⇒ 返回空对象，由 `bootInto` 反向登记浏览器 UA（让引擎跟随浏览器）。
 *
 * 为什么不能直接用「Chrome 默认 UA」：clearance 与 UA 绑定，两边不一致等于白过闸。
 */
async function verificationFingerprint(sid: string): Promise<{ ua?: string; acceptLanguage?: string }> {
  const saved = sessionUaBySource.get(sid);
  if (saved) return { ua: saved };
  try {
    const h = await sourceProxyHeaders(sid);
    const pick = (name: string): string => {
      const k = Object.keys(h).find((x) => x.toLowerCase() === name);
      return k ? String(h[k] ?? '').trim() : '';
    };
    const ua = pick('user-agent');
    const al = pick('accept-language');
    return { ...(ua ? { ua } : {}), ...(al ? { acceptLanguage: al } : {}) };
  } catch {
    return {};
  }
}

/**
 * `#428`（`D12`=A）该源是否显式开了「按源忽略 TLS 校验」。
 *
 * 只读源的 `state.allowInsecureTls`（用户在源管理里显式勾选，界面带风险提示；缺省 false）。
 * 用在 `/api/proxy` 两条半边（GET/POST）—— 封面/图片/媒体/沙箱页 ajax 与引擎走**同一条**通路，
 * 不同步的话会出现「列表能出、封面全裂」这类半通状态。
 */
function sourceAllowsInsecureTls(sid?: string): boolean {
  if (!sid) return false;
  return hub.sources.get(sid)?.state?.allowInsecureTls === true;
}

/** 已告警过的「脚本型 header」源（每个只报一次） */
const warnedScriptHeader = new Set<string>();

/**
 * 取图/媒体代理专用的 HTTP 客户端 —— **复用引擎同一份网络护栏**
 * （全局并发 6 / 单主机 2 / 带宽 30% / 响应体 8MB，见 core `net/index.ts`）。
 *
 * 为什么必须：2026-09-23 起封面/图片**统一走代理**（防盗链 + 动图透传），
 * 此前这个路由用的是**裸 `fetch`** —— 一次发现页就可能有 60 张封面在飞，
 * 无上限扇出正是用户实测过的「占满网络 → 同局域网其它设备卡死」（缺陷类T）的自伤形态。
 * 走护栏后：并发被 6/2 封顶、单响应体被 8MB 截断，且流量计入 `/api/diag` 的 `netStats`（可观测）。
 */
const proxyHttp = createHttpClient();

/** `#367` 代理默认 UA（安卓手机，对齐 Legado 移动端语义）与桌面兜底 UA（蓝奏云类 WAF 补发用） */
const PROXY_UA_MOBILE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const PROXY_UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/* ------------------------------------------------------------------ */
// 批4 C4-2：源医生「单字段试跑 / 选择器探针 / 物料」已拆到 `routes/doctor.ts`（注册顺序与原位置一致）
registerDoctorRoutes(app, {
  hub,
  webRenderer,
  antibotPassPage,
  sourceProxyHeaders,
  sourceAllowsInsecureTls,
  proxyHttp,
  PROXY_UA_MOBILE,
});

// 媒体/图片代理：带 Referer/UA 拉取防盗链资源（漫画图、音频直链、封面）并流式回传
// 用法：/api/proxy?u=<encodeURIComponent(url)>&r=<referer(可选)>&sid=<源 id>&cover=1
// `retry=1`：正文图失败后由前端点击重试时附加 —— 响应头预算 10s（cover=1 优先，仍 6s）
// sid 存在且源声明了 imageDecode / coverDecodeJs 时，服务端在回传前对字节做二次解密
// （对齐 Legado ImageUtils.decode；浏览器无法执行源 JS）
//
// ⚠️ **动图（gif/webp/avif）必须原字节透传**：本路由只做「解密（源要求时）+ content-type 纠正」，
//    不做任何转码/重编码；解密后的类型用**魔数**判定（`sniffImageType` 已覆盖 gif/webp/avif）
//    —— 这样封面是动图时浏览器拿到的是原始动图，动画照常播。
/**
 * `#691` **封面字节缓存** → `#816` B5 起并入 `cache-store`（`cover` 类）。
 *
 * 原因不变：花花短剧/荔枝那类短剧站把图放在 `media.lizdj009.com`，**单张要 8~9 秒**
 * （实测 curl 直连两轮都是 8.9s，不是我们的问题）。发现页一屏 30 张 ⇒ 在 6 个并发槽下
 * 要 40s+，用户切来切去永远在看占位图；而同一批封面在几分钟内会被反复请求（切源回来、
 * 详情页复用、浏览器重排）。
 *
 * 判据与边界（不要放大成「代理全缓存」）：
 *  · 只缓存**完整 200 响应**（图片）；区段/媒体/HTML/JSON 一律不缓存 ——
 *    那些带时效签名或体积巨大，缓存会引发更奇怪的故障；
 *  · 键含 `sid`：同一个图床 URL 在不同源下可能要不同的解密规则；
 *  · 存的是**解密后**的字节（命中零成本）；
 *  · 上限/TTL 不再写死在这里 —— 由 `cache-store` 的配额（设置页可调）统一裁决。
 */
/** 漫画/图集源（Legado `bookSourceType=2`）的页面图单独记到 `manga` 类 */
function isMangaSource(sid: string): boolean {
  const s = hub.sources.get(sid);
  if (!s || String(s.kind) !== 'legado') return false;
  const raw = (s.raw ?? {}) as Record<string, unknown>;
  return Number(raw['bookSourceType']) === 2;
}

/**
 * `#747` **图片解密的串行闸**（同一时刻只跑一张，且每张之前让出一拍事件循环）。
 *
 * 证据（`data/stall-report.log`，2026-11-03 19:58）：
 *   `cover-decode n=87 t=9371ms max=3268ms`、`l1-eval n=53 t=13649ms max=3454ms`，
 *   并伴随 `[stall] recover ms=21351`（事件循环被占死）。
 * 受控实验（本地 1612 章目录 + 本地图床，无公网噪声）：detail 基线 3338ms →
 *   并发 8 张「300ms 同步解密」图 5398ms → 24 张 7595ms → 40 张 7038ms。
 * 对照项：40 张**真实封面**并发时七猫 detail 只从 3477ms 涨到 3530ms（+53ms）⇒
 *   排队不是连接池/调度问题（`/api/proxy` 按 `#424` 收响应头即释放槽，且图片域名与
 *   API 域名不同 origin，undici 池不共享），而是**主线程同步 JS**。
 *
 * 为什么串行 + `setImmediate`：解密脚本在 L1 主线程同步求值，8 张并发就是 8 个
 * 同步块连续占满一拍；串行化把「同时 8 个块」变成「一个块 + 一次让出」。
 * 但**实测只串行还不够**（受控实验：8 张 300ms 解密图时 detail 仍从 1600ms 涨到 3883ms）——
 * 因为队列会在每个块之间立刻接上下一个，只留一个宏任务 tick，目录解析需要很多 tick
 * 才能推进。所以再加一层**前台优先级**：交互请求（`/api/run`、`/api/run/stream`、
 * `/api/aggregate/search`）在飞时解密整体**暂停**（最长 5s，避免图片被彻底饿死），
 * 交互跑完再继续 ⇒ 图片变慢、API 不受拖。
 * 代价是图片更慢（可接受：慢图走占位图），换 API 不再被拖住。失败不阻断后续（`catch` 保证链继续）。
 */
let imageDecodeChain: Promise<unknown> = Promise.resolve();
function queuedDecodeImage(
  sid: string,
  opts: { url: string; bytes: Uint8Array; isCover?: boolean },
): Promise<Uint8Array | null> {
  foregroundGate.noteDecodeQueued();
  const run = imageDecodeChain
    .then(() =>
      foregroundGate.waitIdle().then((waitedMs) => {
        foregroundGate.noteDecodeDeferred(waitedMs);
      }),
    )
    .then(() => new Promise<void>((resolve) => setImmediate(resolve)))
    .then(() => {
      foregroundGate.noteDecodeRun();
      return hub.decodeImage(sid, opts);
    })
    .finally(() => foregroundGate.noteDecodeDone());
  imageDecodeChain = run.catch(() => {});
  return run;
}

// 批4 C4-1 / Task5：`/api/proxy`（GET + POST）拆到 `routes/proxy/{guard,get,post,doc-patch,range-hls,upstream}.ts`
// （注册顺序与原位置一致：GET 先、POST 后，中间不插别的路由）
const proxyDeps = {
  hub,
  dataDir: DATA_DIR,
  cacheStore,
  proxyFailureGate,
  proxyHttp,
  sourceProxyHeaders,
  sourceAllowsInsecureTls,
  mergeSetCookieIntoSource,
  sniffImageType,
  isMangaSource,
  queuedDecodeImage,
  PROXY_UA_MOBILE,
  PROXY_UA_DESKTOP,
};
registerProxyGetRoutes(app, proxyDeps);
registerProxyPostRoutes(app, proxyDeps);

/**
 * `#394` **解析云二级解析**：把「解析页 URL」换成「可播直链」。
 *
 * 场景：AGE 等 RSS 源的选集 href 是 `https://jx…:8443/m3u8/?url=…`（解析云播放器页面，
 * 路径带 `/m3u8/` 骗过「像媒体」判据）⇒ 播放器直载一个 HTML 页 ⇒ `manifestParsingError`。
 * 判定逻辑全部住在 `media-resolve.ts`（可测模块，index 是单体导不出东西）。
 *
 * 请求：`GET /api/media-resolve?u=<encodeURIComponent(地址)>&r=<referer 可选>&sid=<源 id 可选>`
 * 响应：`resolveMediaPage` 的 JSON（`{ok,url,format?,kind,reason?}`；`ok:false` 也回 200 ——
 *       「这个解析页提不出直链」是**结果**不是服务端错误，前端按业务失败展示）。
 *
 * ⚠️ 无凭据只读端点（与 `/api/proxy` 同级；`sid` 只用来带源头 header），SSRF 面与 proxy 相同。
 */
app.get<{ Querystring: { u?: string; r?: string; sid?: string } }>('/api/media-resolve', async (req, reply) => {
  const raw = (req.query.u ?? '').trim();
  if (!/^https?:\/\//i.test(raw)) return reply.code(400).send({ ok: false, url: '', kind: 'none', reason: 'BAD_URL' });
  const srcHeaders = await sourceProxyHeaders(req.query.sid);
  const headers: Record<string, string> = {
    // 桌面 UA：解析云页面按「桌面浏览器打开」渲染，直链提取不受 UA 分流影响（`#367` 的手机 UA 语义是给网盘类的）
    'User-Agent': PROXY_UA_DESKTOP,
    Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    ...srcHeaders,
  };
  if (req.query.r && /^https?:\/\//i.test(req.query.r)) headers['Referer'] = req.query.r;
  const out = await resolveMediaPage({ url: raw, headers, timeoutMs: 20_000 }, (u, o) =>
    proxyHttp.request(u, { ...o, responseType: 'text' as const, priority: 'low' }),
  );
  return reply.send(out);
});

loginRoutes.registerCookiesClear();

loginRoutes.registerSourceCookies();

loginRoutes.registerSourceLogin();

// 修改单个源的开关（启用/禁用 · 搜索 · 发现）
app.post<{
  Params: { id: string };
  // `#428`：`allowInsecureTls`（D12=A）与另三个开关同路 —— 关校验是**每源**的显式决定
  Body: { enabled?: boolean; searchEnabled?: boolean; exploreEnabled?: boolean; allowInsecureTls?: boolean };
}>(
  '/api/sources/:id/state',
  async (req, reply) => {
    const s = hub.setSourceState(req.params.id, req.body);
    if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
    persistSource(req.params.id); // 开关也是源状态，重启要保留
    markSourcesChanged('源开关');
    return { id: s.id, state: s.state };
  },
);

// 单源静态校验
app.post<{ Params: { id: string } }>('/api/sources/:id/validate', async (req, reply) => {
  const s = hub.sources.get(req.params.id);
  if (!s) return reply.code(404).send({ error: 'SOURCE_NOT_FOUND' });
  const engine = hub.registry.get(s.kind);
  if (!engine) return reply.code(404).send({ error: 'ENGINE_MISSING' });
  const issues = engine.validate?.(s.rule) ?? [];
  return { id: s.id, kind: s.kind, ok: issues.every((i) => i.level !== 'error'), issues };
});

/**
 * 字典查词（用户 4-5）。
 *
 * 规则由**前端持有**（`yuedu-dict-rules`，见 `apps/web/src/stores/dict.ts`）：
 * 字典是纯客户端配置，且要支持「导入/新建/启停」即时生效 —— 先不落服务端库，
 * 与书架分组同一策略（Phase 1.4 用户数据迁移时再统一搬到 server 存储）。
 * 服务端只负责**执行**：`urlRule`（`{{key}}` 取词）→ `showRule` 在响应体上求值。
 */
app.post<{ Body: { word?: string; urlRule?: string; showRule?: string; header?: string; baseUrl?: string } }>(
  '/api/dict/query',
  async (req, reply) => {
    const { word, urlRule, showRule, header, baseUrl } = req.body ?? {};
    if (!String(word ?? '').trim() || !String(urlRule ?? '').trim()) {
      return reply.code(400).send({ error: 'BAD_BODY' });
    }
    try {
      return await hub.dictLookup({
        word: String(word),
        urlRule: String(urlRule),
        ...(showRule ? { showRule: String(showRule) } : {}),
        ...(header ? { header: String(header) } : {}),
        ...(baseUrl ? { baseUrl: String(baseUrl) } : {}),
      });
    } catch (e) {
      const err = e as { code?: string; message?: string; detail?: unknown };
      return reply.code(200).send({ error: err.code ?? 'DICT_FAILED', message: err.message ?? String(e), detail: err.detail });
    }
  },
);

const runRoutes = createRunRoutes(app, {
  hub, foregroundGate, lastClientOf, lastOpenedVerify, verificationFingerprint, sourceHealthStore,
  prePlayPanCleanup, quarantineArmOnlySource,
});
runRoutes.registerRun();

// Task5：浏览器共享开关 + 六类缓存治理（原注册位置：音频簇之后、站点定制之前）
registerBrowserCacheRoutes(app, { cacheStore, readBrowserCfg, writeBrowserCfg });

/**
 * 批4 C4-4 / Task5：音频缓存 / 离线任务路由簇（`routes/audio/{stats,jobs,offline}.ts`）。
 *
 * 注册顺序 = 契约（`printRoutes()` 的子节点按注册顺序排列，inject 基线含路由树）：
 * 缓存直出（`GET /api/audio`、`POST /api/audio/status`）→ 离线任务 4 段 → 缓存治理 6 段。
 * 引擎状态（任务表 / 并发闸 / 槽位队列）在 `createAudioOffline()` 里只建一份，两处路由共用。
 */
const audioOffline = createAudioOffline({
  hub,
  audioCache,
  audioJobHistory,
  proxyHttp,
  sourceProxyHeaders,
  sourceAllowsInsecureTls,
  PROXY_UA_MOBILE,
  PROXY_UA_DESKTOP,
});
registerAudioCacheRoutes(app, { audioCache });
registerAudioJobRoutes(app, { audioCache, audioJobHistory, offline: audioOffline });
registerAudioCacheAdminRoutes(app, { audioCache, offline: audioOffline, userStoreOr503 });

/**
 * `#568` **P3 站点定制配置 API**（本地独立配置，按域名）。
 *
 * 语义要点：
 *  · `GET` 不带 `url` = 设置页列表；带 `url` = 阅读器打开某页时**一次拿到命中规则**
 *    （前端不必自己拉全表再匹配 —— 匹配口径只在 core 一份）。
 *  · `PUT` 空内容 = **删除**（UI「清空并保存」与「恢复默认」同义，见 store 注释）。
 *  · 写入成功后**无需重启**：阅读壳每次打开页面都读这份表。
 */
app.get<{ Querystring: { url?: string } }>('/api/site-customize', async (req) => {
  const url = String(req.query?.url ?? '').trim();
  return {
    items: siteCustomizeStore.list(),
    ...(url ? { match: siteCustomizeStore.match(url) } : {}),
  };
});
app.put<{ Body: Partial<SiteCustomize> }>('/api/site-customize', async (req, reply) => {
  const r = siteCustomizeStore.upsert(req.body ?? {});
  if (!r.ok) return reply.code(400).send({ error: r.error });
  console.log(`[yuedu] 站点定制已保存：${String(req.body?.host ?? '')}${r.item ? '' : '（空 ⇒ 已删除）'}`);
  return { ok: true, item: r.item };
});
app.delete<{ Querystring: { host?: string } }>('/api/site-customize', async (req) => {
  const ok = siteCustomizeStore.remove(req.query?.host);
  return { ok };
});

// `#820` B2 第一批：HTTP TTS 路由（`/api/tts/*`）。UI（设置项/播放按钮）留给后续会话。
// 复用 `proxyHttp`（同一个加固 HttpClient：超时/体积/重定向护栏都在这一层）。
registerTtsRoutes(app, {
  store: ttsStore,
  service: createTtsService({
    store: ttsStore,
    http: proxyHttp,
    // `#873` 引擎级 Cookie 罐（`enabledCookieJar` 才读写；落在 DATA_DIR 下）
    cookieFile: path.join(DATA_DIR, 'tts-cookies.json'),
  }),
});

runRoutes.registerRunStream();

runRoutes.registerAggregate();

// ---------------------------------------------------------------------------
// 静态资源（apps/web/dist）；缺失则回退一个最小可用页面，保证 API 可演示
// ---------------------------------------------------------------------------
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  // ★ `#PDF-worker` `.mjs` 必须显式声明 JS 类型。缺了它 ⇒ `application/octet-stream`
  //   ⇒ 浏览器对 `import()` / `new Worker(..., {type:'module'})` 做严格 MIME 校验时会**直接拒绝**。
  //   实测症状：PDF 章节 canvas 恒 0，控制台只有一句
  //   「Setting up fake worker failed」（pdf.js 的 worker 加载失败后回落的提示），
  //   `pdf.worker.min-<hash>.mjs` 本身 `200` 但 content-type 是 octet-stream。
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  // ★ `#249` 补齐位图格式。**此前只有 png/svg/ico** ⇒ 任何 `.jpg` 资源都被发成
  //   `application/octet-stream`，浏览器**拒绝渲染**（`img.src` 加载成功但不解码，
  //   `naturalWidth=0`）而且**控制台只有一句 MIME 警告**，极难定位 ——
  //   探针实测 14 张内置背景图全部 `200` 但 `content-type: application/octet-stream`。
  //   ⚠️ 别只补 jpg：webp/gif/avif 在 Web 端同样是常见格式，一并补上。
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  // `.wasm`：pdf.js 等库的可选 wasm 后端，类型错会被 `WebAssembly.instantiateStreaming` 拒载
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/**
 * `#1060` **未知的 `/api/*` 必须回 JSON 404**，不能落到下面的 SPA 兜底。
 *
 * 兜底会把「接口不存在」变成 `200 + index.html` ⇒ 前端 `r.json()` 只报
 * `Unexpected token '<', "<!doctype "…`（用户实测：工坊「能力缺口」在旧服务端上就是这个错）。
 * 这行报错把排查方向完全带偏：看起来像前端解析 bug，实际是**服务端没有这条路由**
 * （打包产物 `server-bundle.mjs` 比源码旧，或路由写错一个字母）。
 *
 * 必须注册在 `app.get('/*')` 之前：`/api/*` 比 `/*` 具体，Fastify 会优先它；
 * 但语义上仍写成「先挡 API、再兜 SPA」，顺序读代码时不至于以为 SPA 兜底能吃掉 API。
 */
app.all('/api/*', async (req, reply) => reply.code(404).send({ error: 'NOT_FOUND', path: req.url }));

app.get('/*', async (req, reply) => {
  // 每次请求重新探测（构建完成后无需重启即可切到正式 UI）
  const WEB_DIST = resolveWebDist();
  // `#323` 判例：index.html 必须 no-cache（否则浏览器启发式缓存旧 index ⇒ 引用旧 hash 资源 ⇒
  // 用户端整套前端停在旧版本）；带 hash 的 assets 才可 immutable 长缓存。判据唯一实现在 web-dist.ts。
  if (!WEB_DIST) return reply.type('text/html').header('cache-control', 'no-cache').send(FALLBACK_HTML);
  const rel = (req.params as { '*': string })['*'] || 'index.html';
  const file = path.join(WEB_DIST, rel);
  // 注意用 resolve 后比较：Windows 下 rel 会带反斜杠，直接 startsWith(WEB_DIST) 在相对/混合分隔符时恒 false
  if (!path.resolve(file).startsWith(WEB_DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA fallback
    const idx = path.join(WEB_DIST, 'index.html');
    if (fs.existsSync(idx)) return reply.type('text/html').header('cache-control', 'no-cache').send(fs.readFileSync(idx));
    return reply.type('text/html').header('cache-control', 'no-cache').send(FALLBACK_HTML);
  }
  return reply
    .type(MIME[path.extname(file)] ?? 'application/octet-stream')
    .header('cache-control', staticCacheControl(rel))
    .send(fs.readFileSync(file));
});

const FALLBACK_HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<title>EngineHub · 最小演示页</title>
<style>body{font-family:system-ui;margin:40px;background:#0f172a;color:#e2e8f0}input{padding:8px;width:320px}.card{background:#1e293b;padding:12px;margin:8px 0;border-radius:8px}button{padding:8px 16px;cursor:pointer}</style>
</head><body>
<h2>EngineHub 聚合搜索（最小演示页）</h2>
<p>说明：apps/web 尚未构建时显示此回退页。正式 UI 在 <code>apps/web</code> 构建后自动替换。</p>
<input id="kw" placeholder="输入关键词" value="剑来" />
<button onclick="run()">聚合搜索</button>
<div id="out"></div>
<script>
async function run(){
  const kw=document.getElementById('kw').value;
  const out=document.getElementById('out'); out.innerHTML='<p>搜索中…</p>';
  const es=new EventSource('/api/aggregate/search?_='+Date.now());
  // EventSource 仅支持 GET，这里改用 fetch 流式读取
  const resp=await fetch('/api/aggregate/search',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({keyword:kw,limit:8,concurrency:4})});
  const reader=resp.body.getReader(); const dec=new TextDecoder(); let buf='';
  while(true){const {done,value}=await reader.read(); if(done)break; buf+=dec.decode(value,{stream:true});
    let i; while((i=buf.indexOf('\\n\\n'))>=0){const line=buf.slice(0,i); buf=buf.slice(i+2);
      if(line.startsWith('data: ')){const ev=JSON.parse(line.slice(6));
        if(ev.type==='items'){ev.items.forEach(it=>{const d=document.createElement('div');d.className='card';d.textContent=it.kind+': '+it.title;out.appendChild(d);});}
      }}}
  const p=document.createElement('p'); p.textContent='—— 完成 ——'; out.appendChild(p);
}
</script></body></html>`;

  /**
   * `#242` **PID 文件**（`data/server.pid`）—— 让「端口被占」这件事能被说清楚。
   *
   * ## 要解决的真实故障（2026-10-03 用户实测）
   * 用户「关掉了 cmd 窗口」，再双击 `start-server.bat` 被挡：
   * `[YueDu] Port 3000 is ALREADY in use.` 让他以为服务已经停了。
   * 实际占用者是一个**父进程已消失的孤儿**（实测 PID 23304，PPID 12816 已 GONE）——
   * 它是 `#225` 重启端点用 `detached: true` 拉起来的（见 restart 端点的注释：
   * 非 detached 的子进程会随父进程一起没，所以必须 detached）。
   * ⇒ **关 cmd 窗口关不掉它**（它本来就没有控制台），用户陷入「关了又占着」的僵局。
   *
   * 落 PID 文件后：`start-server.bat` 能说出「占用者是本项目的服务，PID=xxxx」，
   * 端点 `/api/system/shutdown` 也能由用户直接把它停掉 —— 不必再去找进程管理器。
   *
   * ## 为什么不能只靠端口号
   * 端口只能证明「有东西在听」，不能证明「那东西是我们自己起的」。
   * PID 文件里额外记 `port` / `argv` / `startedAt`，供脚本与端点核对，避免误杀别人的进程。
   */
  const PID_FILE = path.join(DATA_DIR, 'server.pid');

  function writePidFile(): void {
    try {
      fs.writeFileSync(
        PID_FILE,
        JSON.stringify({ pid: process.pid, port: PORT, argv: process.argv.slice(1), startedAt: new Date().toISOString() }, null, 2),
        'utf8',
      );
    } catch (e) {
      // 写不了不能影响服务（顶多用户仍然只能用老办法停它）
      console.warn('[yuedu] 写 PID 文件失败：', e instanceof Error ? e.message : String(e));
    }
  }

  /** 清 PID 文件 —— 只在**文件里记的确实是自己**时才删（别把别人的记录抹掉） */
  function clearPidFile(): void {
    try {
      if (!fs.existsSync(PID_FILE)) return;
      const rec = JSON.parse(fs.readFileSync(PID_FILE, 'utf8')) as { pid?: number };
      if (rec.pid !== process.pid) return;
      fs.unlinkSync(PID_FILE);
    } catch {
      /* 清不掉不影响退出 */
    }
  }

  /** listen 成功后：落 PID 文件 → 排巡检 → DOM 预热（顺序与拆分前一致） */
  function onListened(): void {
    writePidFile();
    doctorPatrol.start();
    void prewarmDomBackend()?.then((r) => {
      if (r) console.log(`[dom] 预热结果：${JSON.stringify(r)}`);
    });
  }

  /** 进程退出收尾（原 `index.ts` 末尾 signal handler 的函数体，逐行搬移） */
  function dispose(): void {
    try { kvStore.flushSync(); } catch (e) { console.error('[yuedu] KV flushSync 失败：', e); }
    try { sourceLayer.flushSync(); } catch (e) { console.error('[yuedu] 源库 flushSync 失败：', e); }
    try { closeAllSessions(); } catch (e) { console.error('[yuedu] 远程浏览器清理失败：', e); }
    if (userStoreRef) void userStoreRef.close();
    blobStore.close();
    clearPidFile();
  }

  return { app, port: PORT, crashLogDir: CRASH_LOG_DIR, onListened, dispose };
}
