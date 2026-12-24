/**
 * 路由簇**注册装配层**（Task D：`app.ts` 再分层）
 *
 * ## 为什么要有这一层
 * `app.ts` 里原本把「12 个路由簇的 import + 每个簇的依赖对象字面量 + 注册调用」三件事
 * 全写在一起（约 3,800 行的装配层里塞了 48 条 import 与 350 行依赖字面量）。
 * 现在把**这三件事整体搬到这里**，`app.ts` 只保留：
 *  · 服务/存储的构造（`hub`/`liveStore`/`cacheStore`… 那些是本文件的既有单例）；
 *  · 各簇注册的**调用位置**（原位置不动）；
 *  · 与簇无直接关系的内联路由。
 *
 * ## ★ 铁律：注册顺序 = 契约
 * `app.printRoutes({ commonPrefix: false })` 的节点顺序**等于注册顺序**，
 * 而 inject 行为快照含整棵路由树。原文件里各簇的注册点本来就被内联路由与 helper 定义隔开，
 * 所以这里**不合并成一次注册**，而是按「簇族」暴露成组的方法/函数 —— 调用点留在 `app.ts`
 * 的原行位置，顺序与拆分前逐字节一致。
 *
 * ## 依赖类型
 * 各函数的 `deps` 参数一律用 `Parameters<typeof registerXxx>` 推导，
 * 不在本文件里重写一份 deps 类型 —— 避免两处漂移（改簇内 deps 时这里不会静默放过）。
 *
 * ## 为什么三个入口的 deps 是「并集」而不是按簇拆开（R81 / B③ 评审结论）
 * 字段归属表与判定见 `docs/ref/R81-deps-ownership-review.md`：
 *  · 并集只存在于**装配边界**（本文件的三个入口）；每个簇自己的 deps 已经是精确面；
 *  · 真正的归属维度是**能力域**（`hub` / 源库写面 / 批处理 / 存储与配置…），同一批字段被 6~7 段共享
 *    ⇒ 按簇拆会把它们复制 6~10 份，制造同源多真相，且 `app.ts` 的装配点只会更长；
 *  · 翻案条件（语义冲突 / 耦合崩塌 / 规模失控）见该文 §5，命中才动。
 */
import type { FastifyInstance } from 'fastify';
import type { HttpClient } from '@yuedu/core';
import type { TtsStore } from '../tts-store';
import { registerAssetRoutes } from './system/assets';
import { registerBrowserCacheRoutes } from './system/browser-cache';
import { registerDiagRoutes } from './system/diag';
import { registerMaintenanceRoutes } from './system/maintenance';
import { registerOpsRoutes } from './system/ops';
import { registerShelfRoutes } from './system/shelf';
import { registerLiveRoutes } from './live';
import {
  registerSourceEditRoutes,
  registerSourceListRoutes,
  registerSourceOrderRoutes,
  registerSourceRemoveRoutes,
  registerSourceRuleRoutes,
  registerSourceVariableRoutes,
} from './sources/crud';
import { registerSourceExportRoute, registerSourceShareRoutes } from './sources/export';
import { registerSourceHealthRoutes } from './sources/health';
import { registerSourceImportRoutes } from './sources/import';
import { registerTvboxAssetRoutes } from './tvbox/assets';
import {
  registerTvboxCookieRoutes,
  registerTvboxPanCleanupRoutes,
  registerTvboxPanLoginRoutes,
} from './tvbox/cookies';
import { registerTvboxJarProxyRoutes } from './tvbox/jar-proxy';
import { registerTvboxParseRoutes } from './tvbox/parse';
import {
  registerTvboxActivatePreviewRoutes,
  registerTvboxActivateRoutes,
  registerTvboxSubscriptionRoutes,
} from './tvbox/subscriptions';
import { registerDoctorRoutes } from './doctor';
import { registerProxyGetRoutes } from './proxy/get';
import { registerProxyPostRoutes } from './proxy/post';
import { registerAudioJobRoutes } from './audio/jobs';
import { registerAudioCacheAdminRoutes, registerAudioCacheRoutes } from './audio/stats';
import { registerTtsRoutes } from '../tts-routes';
import { createTtsService } from '../tts-service';

/** 取 `registerXxx(app, deps)` 的 deps 类型（唯一来源是簇自己的函数签名） */
type DepsOf<F> = F extends (app: FastifyInstance, deps: infer D) => unknown ? D : never;

/**
 * 运维 / 诊断 / 资源缓存 / 书架：四个簇在 `app.ts` 里原本**连续注册**，
 * 因此这里合成一次调用（不插入任何其它路由，顺序不变）。
 */
export function registerSystemClusters(
  app: FastifyInstance,
  deps: DepsOf<typeof registerAssetRoutes> &
    DepsOf<typeof registerDiagRoutes> &
    DepsOf<typeof registerShelfRoutes> &
    DepsOf<typeof registerOpsRoutes> &
    DepsOf<typeof registerMaintenanceRoutes>,
): void {
  registerAssetRoutes(app, deps);
  registerDiagRoutes(app, deps);
  registerShelfRoutes(app, deps);
  registerOpsRoutes(app, deps);
  // R64：新簇只追加在末尾（路由树顺序 = 契约，见文件头「铁律」）
  registerMaintenanceRoutes(app, deps);
}

/**
 * 源库簇（10 段）。原文件里这 10 段被其它簇与内联路由隔开 ⇒
 * 这里返回逐段方法，调用点仍留在 `app.ts` 的原位置。
 * deps 取 10 个簇签名的**并集**：调用方只写一份依赖字面量，各段按自己的字段取用。
 */
export type SourceClusterDeps = DepsOf<typeof registerSourceListRoutes> &
  DepsOf<typeof registerSourceRuleRoutes> &
  DepsOf<typeof registerSourceImportRoutes> &
  DepsOf<typeof registerSourceEditRoutes> &
  DepsOf<typeof registerSourceOrderRoutes> &
  DepsOf<typeof registerSourceRemoveRoutes> &
  DepsOf<typeof registerSourceVariableRoutes> &
  DepsOf<typeof registerSourceHealthRoutes> &
  DepsOf<typeof registerSourceExportRoute> &
  DepsOf<typeof registerSourceShareRoutes>;

export function createSourceClusters(app: FastifyInstance, deps: SourceClusterDeps) {
  return {
    list: () => registerSourceListRoutes(app, deps),
    rule: () => registerSourceRuleRoutes(app, deps),
    import: () => registerSourceImportRoutes(app, deps),
    edit: () => registerSourceEditRoutes(app, deps),
    order: () => registerSourceOrderRoutes(app, deps),
    remove: () => registerSourceRemoveRoutes(app, deps),
    variable: () => registerSourceVariableRoutes(app, deps),
    health: () => registerSourceHealthRoutes(app, deps),
    exportRoute: () => registerSourceExportRoute(app, deps),
    share: () => registerSourceShareRoutes(app, deps),
  };
}

/** TVBox 簇（9 段）：同样按原位置逐段调用；deps 取 9 个簇签名的并集 */
export type TvboxClusterDeps = DepsOf<typeof registerTvboxSubscriptionRoutes> &
  DepsOf<typeof registerTvboxActivatePreviewRoutes> &
  DepsOf<typeof registerTvboxActivateRoutes> &
  DepsOf<typeof registerTvboxCookieRoutes> &
  DepsOf<typeof registerTvboxPanLoginRoutes> &
  DepsOf<typeof registerTvboxPanCleanupRoutes> &
  DepsOf<typeof registerTvboxParseRoutes> &
  DepsOf<typeof registerTvboxJarProxyRoutes> &
  DepsOf<typeof registerTvboxAssetRoutes>;

export function createTvboxClusters(app: FastifyInstance, deps: TvboxClusterDeps) {
  return {
    subscriptions: () => registerTvboxSubscriptionRoutes(app, deps),
    activatePreview: () => registerTvboxActivatePreviewRoutes(app, deps),
    activate: () => registerTvboxActivateRoutes(app, deps),
    cookie: () => registerTvboxCookieRoutes(app, deps),
    panLogin: () => registerTvboxPanLoginRoutes(app, deps),
    panCleanup: () => registerTvboxPanCleanupRoutes(app, deps),
    parse: () => registerTvboxParseRoutes(app, deps),
    jarProxy: () => registerTvboxJarProxyRoutes(app, deps),
    assets: () => registerTvboxAssetRoutes(app, deps),
  };
}

/** 直播 / IPTV 簇 */
export function registerLiveCluster(app: FastifyInstance, deps: DepsOf<typeof registerLiveRoutes>): void {
  registerLiveRoutes(app, deps);
}

/** 源医生簇（单字段试跑 / 选择器探针 / 物料） */
export function registerDoctorCluster(app: FastifyInstance, deps: DepsOf<typeof registerDoctorRoutes>): void {
  registerDoctorRoutes(app, deps);
}

/** 媒体/图片代理簇（GET 先、POST 后，中间不插别的路由 —— 顺序是契约） */
export function createProxyClusters(
  app: FastifyInstance,
  deps: DepsOf<typeof registerProxyGetRoutes> & DepsOf<typeof registerProxyPostRoutes>,
) {
  return {
    get: () => registerProxyGetRoutes(app, deps),
    post: () => registerProxyPostRoutes(app, deps),
  };
}

/** 浏览器共享开关 + 六类缓存治理簇 */
export function registerBrowserCacheCluster(
  app: FastifyInstance,
  deps: DepsOf<typeof registerBrowserCacheRoutes>,
): void {
  registerBrowserCacheRoutes(app, deps);
}

/** 音频簇：缓存直出 → 离线任务 → 缓存治理（三段顺序即契约） */
export function createAudioClusters(
  app: FastifyInstance,
  deps: DepsOf<typeof registerAudioJobRoutes> & DepsOf<typeof registerAudioCacheAdminRoutes>,
) {
  return {
    cache: () => registerAudioCacheRoutes(app, deps),
    jobs: () => registerAudioJobRoutes(app, deps),
    admin: () => registerAudioCacheAdminRoutes(app, deps),
  };
}

/** HTTP TTS 簇：合成服务在这里按「同一份 store + 同一份加固 HttpClient」构造，避免路由层自建网络栈 */
export function registerTtsCluster(
  app: FastifyInstance,
  deps: { store: TtsStore; http: HttpClient; cookieFile: string },
): void {
  registerTtsRoutes(app, {
    store: deps.store,
    service: createTtsService({ store: deps.store, http: deps.http, cookieFile: deps.cookieFile }),
  });
}
