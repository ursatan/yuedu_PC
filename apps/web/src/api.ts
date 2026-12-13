// 与 Fastify 服务通信的薄封装（REST + SSE 流式聚合）

import { androidToast } from './android-toast';
// `#482` 验证门：拿到 `needVerification` 时等人工在浮层里过验证，通过后自动重跑一次
import { requestVerification } from './utils/verification-gate';
// `#208` ⑤ UI 集成：口令解码与直链规则类型来自契约层（深路径入口，见 `core/contract/index.ts` 的「两处放行」）
import type { DirectLinkUploadRule, SourceHealth } from '@yuedu/core/contract';
// P0（解耦加固）：`/api/*` 的请求/响应 DTO 已收进契约层（`@yuedu/core/contract/api`）。
// 这里**原样 re-export** ⇒ 调用方（views/stores）继续从 `../api` 取类型，import 路径不必改；
// 服务端用的是同一份声明，改字段名两侧会一起报错（此前只有跑起来才知道）。
import type {
  CmsCategoryItem,
  EngineEvent,
  EngineInfo,
  MediaResolveResult,
  NeedVerification,
  RunDiagnostics,
  RunResponse,
  ScanSummary,
  SourceImportFormat,
  SourceImportFormatHint,
  SourceImportJobFailedRow,
  SourceImportJobProgress,
  SourceImportLiveItem,
  SourceImportLivePlaylist,
  SourceImportPreviewItem,
  SourceImportPreviewResponse,
  SourceImportResult,
  SourceImportTriage,
  SourceInfo,
  SourcesPayload,
  SrcState,
  TrashItem,
  UrlResolveItem,
  UrlResolveMatch,
  ValidateSummary,
  // `#1051` 直播簇：本地使用（下面还有一次 `export type` 给调用方）
  LiveCatchupInfo,
  LiveChannelItem,
  LiveEpgProgram,
  LiveEpgResult,
  LiveEpgSlot,
  LiveGroupItem,
  LivePlaylistResult,
  LiveSourceImportResult,
  LiveSourceItem,
  EpgSourceItem,
  EpgSourcesResult,
  // `#1052` TVBox 网盘簇：同上
  PanCleanupResult,
  PanCookies,
  PanHarvestResult,
  PanLoginStartResult,
  PanLoginState,
  PanPlatform,
  TvboxCookies,
  // `#1053` 备份 / WebDAV 簇：同上（服务端 `webdav-sync` / `webdav-backup` / `backup-build` /
  // `legado-backup` 用的是同一份声明，改字段名两侧一起红）
  BackupExportResult,
  BackupFormat,
  BackupInspectResult,
  BackupModeOption,
  BackupModesPayload,
  BackupOptionMeta,
  BackupOptionsPayload,
  WebDavBackupItem,
  WebDavBackupResult,
  WebDavBackupsPayload,
  WebDavCheckOutcome,
  WebDavPublicConfig,
  WebDavRestoreResult,
  WebDavState,
  WebDavSyncReport,
  // `#1054` 源分享 / 直链 / 系统代理簇：同上
  DirectLinkState,
  DirectLinkTestOutcome,
  DirectLinkUploadResult,
  NetworkProxyState,
  SharePassphraseOutcome,
  SharePassphraseResult,
  // `#1055` 源订阅 / TVBox 订阅簇：同上
  SourceSubFormat,
  SourceSubscription,
  TvboxActivatePreview,
  TvboxActivatePreviewEntry,
  TvboxActivatePreviewLine,
  TvboxActivateVerdict,
  TvboxActivationLine,
  TvboxActivationResult,
  TvboxActiveRepo,
  TvboxSubscription,
  TvboxSubscriptionImportResult,
  TvboxSubscriptionsPayload,
  // `#1056` TVBox 本地包 / 蜘蛛资产簇：同上
  TvboxAssetItem,
  TvboxAssetKind,
  TvboxAssetUploadResult,
  TvboxAssetsPayload,
  TvboxPackageConfigInfo,
  TvboxPackageConfigResult,
  TvboxPackageInfo,
  TvboxPackageInstallResult,
  TvboxPackagesPayload,
  // `#1057` 健康检查 / 全链验证簇：同上
  HealthCheckItem,
  HealthCheckOpts,
  HealthCheckStartResult,
  HealthJob,
  VerifyLogLine,
  VerifyOpts,
  VerifyOutcome,
  VerifyStage,
  VerifyStageKey,
  // `#1058` 源导入 / 导入预览任务 / 净化规则导入预览簇：同上
  ImportInput,
  ImportPreviewJob,
  ReplaceRuleImportPreview,
  // `#1059` 书内备注 / 搜索历史 / 资源缓存统计簇：同上
  AssetCleanResult,
  AssetStats,
  BookMemo,
  SearchHistoryEntry,
} from '@yuedu/core/contract';
export type {
  // `#1059` 书内备注 / 搜索历史 / 资源缓存统计簇（views 继续从 `../api` 取类型）
  AssetCleanResult,
  AssetStats,
  BookMemo,
  SearchHistoryEntry,
  // `#1058` 源导入 / 导入预览任务 / 净化规则导入预览簇（views 继续从 `../api` 取类型）
  ImportInput,
  ImportPreviewJob,
  ReplaceRuleImportPreview,
  // `#1057` 健康检查 / 全链验证簇（views 继续从 `../api` 取类型）
  HealthCheckItem,
  HealthCheckOpts,
  HealthCheckStartResult,
  HealthJob,
  VerifyLogLine,
  VerifyOpts,
  VerifyOutcome,
  VerifyStage,
  VerifyStageKey,
  // `#1056` TVBox 本地包 / 蜘蛛资产簇（views 继续从 `../api` 取类型）
  TvboxAssetItem,
  TvboxAssetKind,
  TvboxAssetUploadResult,
  TvboxAssetsPayload,
  TvboxPackageConfigInfo,
  TvboxPackageConfigResult,
  TvboxPackageInfo,
  TvboxPackageInstallResult,
  TvboxPackagesPayload,
  // `#1055` 源订阅 / TVBox 订阅簇（views 继续从 `../api` 取类型）
  SourceSubFormat,
  SourceSubscription,
  TvboxActivatePreview,
  TvboxActivatePreviewEntry,
  TvboxActivatePreviewLine,
  TvboxActivateVerdict,
  TvboxActivationLine,
  TvboxActivationResult,
  TvboxActiveRepo,
  TvboxSubscription,
  TvboxSubscriptionImportResult,
  TvboxSubscriptionsPayload,
  // `#1054` 源分享 / 直链 / 系统代理簇（views 继续从 `../api` 取类型）
  DirectLinkState,
  DirectLinkTestOutcome,
  DirectLinkUploadResult,
  NetworkProxyState,
  SharePassphraseOutcome,
  SharePassphraseResult,
  // `#1053` 备份 / WebDAV 簇（views 继续从 `../api` 取类型）
  BackupExportResult,
  BackupFormat,
  BackupInspectResult,
  BackupModeOption,
  BackupModesPayload,
  BackupOptionMeta,
  BackupOptionsPayload,
  WebDavBackupItem,
  WebDavBackupResult,
  WebDavCheckOutcome,
  WebDavPublicConfig,
  WebDavRestoreResult,
  WebDavState,
  WebDavSyncReport,
  CmsCategoryItem,
  EngineEvent,
  EngineInfo,
  MediaResolveResult,
  NeedVerification,
  RunDiagnostics,
  RunResponse,
  ScanSummary,
  SourceInfo,
  SourcesPayload,
  SrcState,
  TrashItem,
  UrlResolveItem,
  UrlResolveMatch,
  ValidateSummary,
  ValidationIssue,
} from '@yuedu/core/contract';
// `#740` 纯 Web 端验证码浮层的类型（认领 consumer / pending 元数据）
import type { VerifyCodeConsumer, VerifyCodeMeta } from './utils/verify-code';

const BASE = '/api';

export async function getEngines(): Promise<EngineInfo[]> {
  const r = await fetch(`${BASE}/engines`);
  return r.json();
}

/**
 * `#394` **解析云二级解析**：把解析页 URL（如 AGE 选集的 `jx…:8443/m3u8/?url=…`）
 * 换成可播直链。`ok:false` 是**业务结果**不是网络错误（服务端恒回 200）。
 */
export async function resolveMediaPage(u: string): Promise<MediaResolveResult> {
  const r = await fetch(`${BASE}/media-resolve?u=${encodeURIComponent(u)}`);
  const j = (await r.json().catch(() => null)) as MediaResolveResult | null;
  if (!j) return { ok: false, url: '', kind: 'none', reason: `HTTP_${r.status}` };
  return j;
}


export async function getSourcesPayload(kind?: string): Promise<SourcesPayload> {
  const url = kind ? `${BASE}/sources?kind=${encodeURIComponent(kind)}` : `${BASE}/sources`;
  const r = await fetch(url);
  const j = await r.json();
  return {
    sources: (j.sources ?? []) as SourceInfo[],
    removed: (j.removed ?? []) as string[],
    trash: (j.trash ?? []) as TrashItem[],
  };
}

export async function getSources(kind?: string): Promise<SourceInfo[]> {
  return (await getSourcesPayload(kind)).sources;
}

/**
 * `#625` 粘贴链接 ⇒ 反查该用哪个源（纯本地判定，服务端不发请求）。
 * 多行 / 数组都吃（上游 `bookUrls.split("\n")`）。
 */
export async function resolveUrlSource(url: string | string[]): Promise<{ total: number; hit: number; candidates: number; items: UrlResolveItem[] }> {
  const r = await fetch(`${BASE}/shelf/resolve-url`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const j = (await r.json().catch(() => null)) as
    | { total?: number; hit?: number; candidates?: number; items?: UrlResolveItem[]; error?: string; detail?: string }
    | null;
  if (!j) throw new Error(`HTTP_${r.status}`);
  if (j.error) throw new Error(j.detail || j.error);
  return { total: j.total ?? 0, hit: j.hit ?? 0, candidates: j.candidates ?? 0, items: j.items ?? [] };
}

/** 恢复已删除（`#269` 选择式）：给 `ids` 只恢复所选；不给 = 清空墓碑（全部恢复） */
export async function restoreRemoved(ids?: string[]): Promise<{ cleared: number; total: number }> {
  const r = await fetch(`${BASE}/sources/restore-removed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ids?.length ? { ids } : {}),
  });
  return r.json();
}

/** `#269` 清空已删除列表（`#645` 起语义 = 恢复全部：文件源重扫回来、用户源用 raw 重新入库） */
export async function clearRemoved(): Promise<{ cleared: number }> {
  const r = await fetch(`${BASE}/sources/clear-removed`, { method: 'POST' });
  return r.json();
}

/** `#645` 永久删除：把所选回收站条目真正丢掉（用户源 raw 丢弃；文件源文件不删、不再加载） */
export async function purgeRemoved(ids: string[]): Promise<{ purged: number }> {
  const r = await fetch(`${BASE}/sources/purge-removed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  return r.json();
}

export async function setSourceState(
  id: string,
  patch: Partial<SrcState>,
): Promise<{ id: string; state: SrcState }> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return r.json();
}

/**
 * SSE 聚合搜索：用 fetch 流式读取（服务端是 POST）。
 * onEvent 在每条 EngineEvent 到达时回调。
 */
export async function aggregateSearch(
  keyword: string,
  opts: { kinds?: string[]; groups?: string[]; limit?: number; concurrency?: number;
          /** `#273` 源白名单：只搜这几个（idle 懒加载 / 单源翻页） */
          sourceIds?: string[]; page?: number;
          /**
           * `#292` 中止信号：弹层/对话框关闭 ⇒ abort。
           *
           * ⚠️ 不能进 body（`JSON.stringify` 会把 `AbortSignal` 序列化成 `{}`）——
           * 所以这里显式解构出来只给 fetch 用（与 `runAction` 同一处理）。
           */
          signal?: AbortSignal } = {},
  onEvent: (ev: EngineEvent) => void,
): Promise<void> {
  const { signal, ...rest } = opts;
  const r = await fetch(`${BASE}/aggregate/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ keyword, ...rest }),
    signal,
  });
  if (!r.body) return;
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 2);
      if (line.startsWith('data: ')) {
        try {
          const ev = JSON.parse(line.slice(6)) as EngineEvent;
          /*
           * 源脚本 toast（`java.toast` / `java.longToast`）随 SSE 流逐条下发。
           * 集中在这里展示即可 —— 聚合搜索的调用方都不必各自处理（与 `runAction` 的
           * `showRunToasts` 同一意图：反馈通路只在一个地方）。
           */
          if (ev.type === 'toast') {
            const s = String(ev.text ?? '').trim();
            if (s) androidToast(s);
          }
          onEvent(ev);
        } catch {
          /* ignore malformed */
        }
      }
    }
  }
}

/*
 * `EngineEvent`（聚合搜索 SSE 的每条事件）**不再是本文件的自有类型** ——
 * 服务端 `apps/server/src/index.ts` 的 `/api/aggregate/search` 往外写的就是它
 * （`hub.aggregateSearch()` 产出的 `EngineEvent`），此前两边各写一份：
 * 这里写 `items: unknown[]`、引擎侧写 `items: UnifiedListResult['items']` ⇒ 改名不报错。
 * 现统一取 `@yuedu/core/contract` 那一份（已在文件头的 `export type` 里原样转发）。
 */

// ---- M5：源编辑 / 删除 / 批量校验 / 调试运行 ----

export async function updateSource(
  id: string,
  raw: unknown,
  opts: { migrateId?: boolean } = {},
): Promise<{ id: string; kind: string; name?: string; idChanged?: { from: string; to: string }; idChangeSkipped?: string }> {
  /**
   * `#647` 走 **body 版**（`POST /sources/save`），不用 `PUT /sources/:id`。
   *
   * 原因：源 id = `bookSourceUrl` 规范化，而部分源的 `bookSourceUrl` 是**长文本**
   * （实测 📚木里聚合：120+ 字符的项目说明）⇒ 塞进路径会撞 URL 长度上限，
   * 前端只看到 `保存失败：Bad Request` / `414`。
   */
  const r = await fetch(`${BASE}/sources/save`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // `#1050` `migrateId`：改域名后把 id 一起搬到新域名（服务端还要迁书架/登录态/置顶/体检）
    body: JSON.stringify({ id, raw, ...(opts.migrateId ? { migrateId: true } : {}) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function getCmsCategories(id: string): Promise<{ count: number; items: CmsCategoryItem[] }> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/categories`);
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function refreshCmsCategories(id: string): Promise<{ count: number; items: CmsCategoryItem[] }> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/categories/refresh`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function deleteSource(id: string): Promise<void> {
  /**
   * `#647` 走 **body 版**（`POST /sources/delete`）。
   *
   * 实测（📚木里聚合）：`DELETE /api/sources/<120+ 字符的 id>` ⇒ **HTTP 414**（URI Too Long），
   * 界面上就是「删除失败 414」，这个源从此删不掉；同一列表里 id 短的源正常。
   * 服务端已提供 body 版（路径版保留兼容），前端改用它即可，无需关心 id 有多长。
   */
  const r = await fetch(`${BASE}/sources/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  if (!r.ok) throw new Error('删除失败 ' + r.status);
}

/**
 * `#359` **源变量**（Legado「设置源变量」）—— `source.getVariable()` 读的就是它。
 *
 * 为什么必须有这个入口：qyyuapi 那一类聚合源（`Movieffm` / `剧迷` / `西瓜卡通` /
 * `袋鼠影视` / `爱动漫网`）的 `sourceUrl` / `searchUrl` 写成
 * `名@js:Get('url')...`，而 `Get(e)` 的定义就是 `JSON.parse(source.getVariable())[e]`
 * ⇒ **源变量为空时 `JSON.parse('')` 直接抛 `Unexpected end of JSON input`**。
 * 上游同源：`BaseSource.getVariable()` = `CacheManager.get("sourceVariable_…") ?: ""`
 * （`BaseSource.kt:351`），App 里也是用户手动填的（`RssSortActivity.setSourceVariable`）。
 *
 * ★ 服务端端点早就有了（`/api/sources/:id/variable` 的 GET/POST），缺的只是界面
 *   ⇒ 用户看到报错也**无处可填**。这一层只做 IO。
 */
export async function getSourceVariable(id: string): Promise<string> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/variable`);
  if (!r.ok) return '';
  const j = (await r.json()) as { value?: string };
  return typeof j.value === 'string' ? j.value : '';
}
/**
 * `#583` **源脚本 UI 动作**（Legado 图片选项 `click` / `ruleContent.callBackJs`）。
 *
 * 浏览器不能跑源 jsLib（那是引擎侧的 JS 环境）⇒ 这段 JS 一律交服务端在**该源的真实环境**里
 * 求值，返回它要弹出的面板地址（`java.showBrowser` 记录的 data URL）。
 *
 * 两种入参：
 *  · 正文图片按钮：`{ code }`（选项 JSON 里的 `click` 原文）；
 *  · 详情页「源按钮」：`{ event }`（服务端从源的 `ruleContent.callBackJs` 取脚本）。
 */
export async function evalSourceUi(
  sourceId: string,
  opts: { code?: string; event?: string; bookUrl?: string; bookName?: string; chapterUrl?: string },
): Promise<{ value?: string; browserUrl?: string; toasts?: string[] }> {
  const r = await fetch(`${BASE}/source-ui/eval`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, ...opts }),
  });
  const j = (await r.json()) as { error?: string; value?: string; browserUrl?: string; toasts?: string[] };
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function setSourceVariable(id: string, value: string): Promise<string> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/variable`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ value }),
  });
  const j = (await r.json()) as { value?: string };
  if (!r.ok) throw new Error(String((j as { error?: string }).error ?? r.status));
  return typeof j.value === 'string' ? j.value : '';
}

/**
 * 源**置顶 / 置底 / 取消置顶**（`#166` / `#238`）。
 *
 * 服务端只改 `customOrder` 并落盘（上游 `BookSource.customOrder`，
 * 见 `BookSource.kt:46` 与 `BookSourceDao.kt` 的 `order by customOrder asc`）。
 * ★ **不要**改用 `updateSource()` 传整份源来实现这件事 —— 那是全量替换，客户端少回传一个字段就把源改坏。
 *
 * `#238` 起「置顶态」由**服务端的有序名单**维护 ⇒
 *  · 支持**多个源同时置顶**，最后置顶的排在最顶；
 *  · 取消置顶能**精确排回置顶前**的位置（原值存在服务端，不再依赖前端内存 Map）；
 *  · 返回 `pinned`（当前完整名单，索引 0 = 最顶）与 `customOrder`（受影响源的新值）
 *    ⇒ 前端**就地更新**那一行即可，不必全量重拉 570 个源（那正是「点一下要等一会儿」的成因）。
 */
export async function setSourceOrder(
  id: string,
  position: 'top' | 'bottom' | 'reset',
): Promise<{ ok: boolean; customOrder: number; pinned?: string[]; approximated?: boolean }> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/order`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function validateAll(): Promise<ValidateSummary> {
  const r = await fetch(`${BASE}/sources/validate-all`, { method: 'POST' });
  return r.json();
}

export async function runAction(
  sourceId: string,
  action: string,
  opts: {
    keyword?: string;
    page?: number;
    id?: string;
    filters?: Record<string, string>;
    extra?: Record<string, unknown>;
    /** `#306` 跨页通道：上一页结果给的下一页 URL，原样回传（与页码无关的那类源） */
    nextUrl?: string;
    /**
     * `#482` **不要再为同一条请求弹第二次验证浮层**（内部重试用）。
     *
     * 撞 CF 时服务端已自动开好内嵌验证会话；`runAction` 会等用户在浮层里过完验证，
     * 然后**自动重跑一次**。重跑必须带这个标记，否则「过不了验证的源」会变成
     * 「浮层关不掉 + 请求无限重放」。
     */
    noVerifyRetry?: boolean;
    /**
     * `#241` **中断上一次请求**。
     *
     * 为什么要它：发现页切分类 / 切源时，旧请求还在飞（有的源单次 home 要 2~5s）。
     * 旧实现是「排队等它跑完」⇒ 用户点了新分类要干等好几秒。
     * `AbortController` 能让浏览器**立刻丢掉这个响应**（连接一起断掉），
     * 新请求立即发出。
     *
     * ⚠️ 服务端**不会**因此停止手上的活（它已经把请求发给源站了）——
     *   这里省掉的是「用户等它」和「一份响应体传输」，不是源站侧的请求。
     *   这一点在 `stores/discover.ts` 的注释里也写明了，避免误以为省了带宽。
     */
    signal?: AbortSignal;
  } = {},
): Promise<RunResponse> {
  // ★ `signal` 只给 fetch 用，**不能**进 body（JSON.stringify 会把它序列化成 `{}` 发给服务端）
  const { signal, noVerifyRetry, ...bodyOpts } = opts;
  const r = await fetch(`${BASE}/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...bodyOpts }),
    signal,
  });
  /**
   * P0：返回值形状取契约层 `RunResponse`（引擎结果 ∪ `RunDiagnostics`）——
   * 服务端 `POST /api/run` 用的同一份声明，`toasts`/`needVerification`/`netChallenge`/
   * `netTruncated` 改名时这里一起红（此前是 `unknown`，各调用方各自 `as` 猜）。
   * 失败分支的形状见契约 `RunErrorPayload`（`describeRunError` 从里面取 `detail.input`）。
   */
  const j = (await r.json().catch(() => ({}))) as RunResponse;
  /**
   * `#482` **撞 CF / 验证码 ⇒ 在页面内的浮层里过验证，过完自动重跑一次**。
   *
   * 之前这类请求只是干报错（「HTTP 403」/「0 张卡片」），用户得自己跑到源管理里点「登录」、
   * 再去找那只弹出的独立 Chrome —— 现在服务端已经在响应里带回了开好的验证会话，
   * 这里等用户过完（`requestVerification` 内部按源去重，多个动作只弹一次），通过后重跑。
   *
   * ★ 客户端已 abort（切源/关页面）时**不等待**：门一开就是几十秒，挂着一个没人看的浮层没意义。
   */
  const need = pickNeedVerification(j);
  if (need && !noVerifyRetry && !signal?.aborted) {
    const passed = await requestVerification({ sourceId, sessionId: need.sessionId, url: need.url });
    if (passed) return runAction(sourceId, action, { ...opts, noVerifyRetry: true });
  }
  /**
   * `#642` **撞了挑战页但没能开成验证窗**（服务端没有完整浏览器 / 开窗抛错）⇒ 明确说一句。
   *
   * 旧行为是「静默 0 条」：用户以为源坏了，实际是站点拦截页。有 `needVerification` 时
   * 上面的浮层已经说清了，这里不再重复打扰。
   */
  if (!need) showNetChallengeNotice(j);
  /**
   * 用户 2026-12-06 实测（RSS「˃̶͈ ꇴ ˂̶͈」）：源脚本的**校验/密钥提示只出现在 cmd 窗口**。
   * 真因：`showRunToasts` 只在 `r.ok` 之后调用 —— 而校验失败时源脚本会抛错（500），
   * toast 恰好是**唯一**能说明「为什么失败」的原话（「请于登录ui输入源作者名」「密钥格式错误」）。
   * ⇒ 失败分支也要先把 toast 弹出来，再抛错误。
   */
  showRunToasts(j);
  if (!r.ok) throw new Error(describeRunError(j, r.status));
  showNetTruncatedNotice(j);
  return j;
}

/**
 * `#512` **详情流式**（SSE）：`info` 事件先到（书籍信息，无目录），`done` 带完整结果。
 *
 * 为什么要有它：目录是详情页最耗时的一段（一次额外抓取 + 数百上千章逐章求值），而书名/作者/
 * 简介/封面早就求值完了。走流式后前端可以先渲染详情头部，目录到了再补列表。
 *
 * ⚠️ 任何异常（老服务端没有该路由 / 流中断）都向上抛 ⇒ 调用方回退普通 `runAction`，
 * 从而保留验证重试、toast、截断提示等既有语义。
 */
/**
 * `#515` 渲染是否共享宿主浏览器（设置页开关，服务端持久化到 `data/browser-config.json`）。
 *
 * `persisted` = 落盘值（null 表示从未设置过），`env` = 环境变量是否开启了它 ——
 * 设置页据此展示「跟随环境变量 / 已显式设置」的区别。
 */
/** `#516` 清空所有源 Cookie（含渲染凭证）；返回被清的源数与删掉的 context 凭证文件数 */
export async function clearAllCookies(): Promise<{ cleared: number; ctxFiles: number }> {
  const r = await fetch(`${BASE}/cookies`, { method: 'DELETE' });
  if (!r.ok) throw new Error(`cookies ${r.status}`);
  return (await r.json()) as { cleared: number; ctxFiles: number };
}
export async function getBrowserContextMode(): Promise<{ enabled: boolean; persisted: boolean | null; env: boolean }> {
  const r = await fetch(`${BASE}/browser/context`);
  if (!r.ok) throw new Error(`browser/context ${r.status}`);
  return (await r.json()) as { enabled: boolean; persisted: boolean | null; env: boolean };
}
export async function setBrowserContextMode(enabled: boolean): Promise<void> {
  const r = await fetch(`${BASE}/browser/context`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!r.ok) throw new Error(`browser/context ${r.status}`);
}

export async function runDetailStream(
  sourceId: string,
  id: string,
  onInfo: (d: Record<string, unknown>) => void,
): Promise<Record<string, unknown>> {
  const r = await fetch(`${BASE}/run/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action: 'detail', id }),
  });
  if (!r.ok) throw new Error(`detail stream unavailable (${r.status})`);
  // `#695` 帧解析收进 `readSse`（原本这里手写一份，与流式校验重复）
  let result: Record<string, unknown> | null = null;
  await readSse(r, (event, j) => {
    if (event === 'info') onInfo(j);
    else if (event === 'done') result = j;
    else if (event === 'error') throw new Error(String(j['message'] ?? j['error'] ?? 'detail failed'));
  });
  if (!result) throw new Error('detail stream ended without done');
  return result;
}

// ---------------------------------------------------------------------------
// `#482` 内嵌验证窗（Cloudflare / 验证码：不弹独立 Chrome，在页面里的浮层内过）
// ---------------------------------------------------------------------------

/** 从 `/api/run` 的响应里取验证提示（**成功与失败 body 都可能带**）；没有则 `null` */
export function pickNeedVerification(j: unknown): NeedVerification | null {
  const v = (j ?? ({} as Record<string, unknown>)) as Record<string, unknown>;
  const n = v['needVerification'] as Record<string, unknown> | undefined;
  if (!n || typeof n['sessionId'] !== 'string') return null;
  return { sessionId: String(n['sessionId']), url: String(n['url'] ?? ''), phase: String(n['phase'] ?? '') };
}

async function verifyCall(path: string, method: 'GET' | 'POST' | 'DELETE', body?: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(String(j['message'] ?? j['error'] ?? `${method} ${path} 失败（${r.status}）`));
  return j;
}

/** 开验证会话（同一源复用；服务端浏览器在后台启动，本调用不阻塞到就绪） */
export async function startVerification(sourceId: string, url?: string): Promise<NeedVerification> {
  const j = await verifyCall(`/sources/${encodeURIComponent(sourceId)}/verify/start`, 'POST', { ...(url ? { url } : {}) });
  return { sessionId: String(j['id'] ?? ''), url: String(j['url'] ?? url ?? ''), phase: String(j['phase'] ?? 'starting') };
}

/** 该源当前有没有在跑的验证会话 */
export async function verificationStatus(sourceId: string): Promise<NeedVerification | null> {
  const j = await verifyCall(`/sources/${encodeURIComponent(sourceId)}/verify`, 'GET');
  const s = j['session'] as Record<string, unknown> | null | undefined;
  return s && typeof s['id'] === 'string'
    ? { sessionId: String(s['id']), url: String(s['url'] ?? ''), phase: String(s['phase'] ?? '') }
    : null;
}

/** 帧流（SSE）：与聚合搜索同一套 `fetch + reader` 解析（项目里不用 `EventSource`） */
export async function verificationStream(
  sessionId: string,
  onEvent: (ev: Record<string, unknown>) => void,
  signal: AbortSignal,
): Promise<void> {
  const r = await fetch(`${BASE}/verify/${encodeURIComponent(sessionId)}/stream`, { signal });
  if (!r.body) return;
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 2);
        if (!line.startsWith('data: ')) continue;
        try {
          onEvent(JSON.parse(line.slice(6)) as Record<string, unknown>);
        } catch {
          /* 坏帧跳过 */
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* 忽略 */
    }
  }
}

/** 输入回灌：`type` = click / move / wheel / text / key；`x,y` 为**页面 CSS 像素** */
export async function verificationInput(
  sessionId: string,
  ev: {
    type: 'click' | 'move' | 'wheel' | 'text' | 'key';
    x?: number;
    y?: number;
    text?: string;
    key?: string;
    /** `key` 的物理键位（`Input.dispatchKeyEvent` 的 `code`；缺省由服务端按 `key` 推） */
    code?: string;
    deltaY?: number;
  },
): Promise<void> {
  await verifyCall(`/verify/${encodeURIComponent(sessionId)}/input`, 'POST', ev);
}

/** 换地址（同一只浏览器，不重开进程） */
export async function verificationNavigate(sessionId: string, url: string): Promise<void> {
  await verifyCall(`/verify/${encodeURIComponent(sessionId)}/navigate`, 'POST', { url });
}

/** 抓 Cookie 写入该源（与登录窗同一套过滤/落盘）⇒ 后续重放能带上清关凭据 */
export async function verificationHarvest(
  sessionId: string,
  opts: { close?: boolean } = {},
): Promise<{ ok: boolean; count: number; picked: string[] }> {
  const j = await verifyCall(`/verify/${encodeURIComponent(sessionId)}/harvest`, 'POST', opts);
  return { ok: j['ok'] === true, count: Number(j['count'] ?? 0), picked: (j['picked'] as string[]) ?? [] };
}

/** 关闭验证会话（保留浏览器进程与 profile，后续重放还要用） */
export async function verificationClose(sessionId: string): Promise<void> {
  await verifyCall(`/verify/${encodeURIComponent(sessionId)}`, 'DELETE');
}

/* =========================================================================
 * `#740` `java.getVerificationCode`：**纯 Web 端**的验证码浮层通道
 *
 * 服务端半边（`#727`）已齐：pending / frame / state / 提交 / 取消 / 换一张。
 * 桌面端主进程走同一组端点开 `BrowserWindow`；这里给浏览器用户用，并用
 * `consumer=web` 做**认领**（谁先认领谁独占，避免双开窗口）。
 * ========================================================================= */
export type {
  VerifyCodeConsumer,
  VerifyCodeMeta,
  VerifyCodeState,
} from './utils/verify-code';

async function verifyCodeJson(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const r = await fetch(`${BASE}${path}`, { cache: 'no-store', ...init });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(String(j['message'] ?? j['error'] ?? `${path} 失败（${r.status}）`));
  return j;
}

/** 当前等待输入的验证码请求（已被桌面端认领的不会下发） */
export async function verifyCodePending(consumer: VerifyCodeConsumer = 'web'): Promise<VerifyCodeMeta[]> {
  const j = await verifyCodeJson(`/verify-code/pending?consumer=${encodeURIComponent(consumer)}`);
  const list = j['pending'];
  return Array.isArray(list) ? (list as VerifyCodeMeta[]) : [];
}

/**
 * 认领（独占）某个验证码请求。
 * `ok:false` 是**业务结果**（已被另一端认领 / 已结束），不是异常 ⇒ 调用方据此不弹窗。
 */
export async function claimVerifyCode(
  id: string,
  consumer: VerifyCodeConsumer = 'web',
): Promise<{ ok: boolean; claimedBy?: VerifyCodeConsumer; error?: string; message?: string }> {
  const r = await fetch(`${BASE}/verify-code/${encodeURIComponent(id)}/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ consumer }),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return {
    ok: r.ok && j['ok'] === true,
    ...(typeof j['claimedBy'] === 'string' ? { claimedBy: j['claimedBy'] as VerifyCodeConsumer } : {}),
    ...(typeof j['error'] === 'string' ? { error: j['error'] } : {}),
    ...(typeof j['message'] === 'string' ? { message: j['message'] } : {}),
  };
}

/** 验证码画面（服务端截图 data URL；`error:'STARTING'` = 浏览器还在起） */
export async function verifyCodeFrame(
  id: string,
): Promise<{ ok: boolean; frame?: string; error?: string }> {
  const r = await fetch(`${BASE}/verify-code/${encodeURIComponent(id)}/frame`, { cache: 'no-store' });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return {
    ok: r.ok && j['ok'] === true,
    ...(typeof j['frame'] === 'string' ? { frame: j['frame'] } : {}),
    ...(typeof j['error'] === 'string' ? { error: j['error'] } : {}),
  };
}

/** 当前状态（等待中 / 已提交 / 取消 / 超时 / 失败 + 错误文案） */
export async function verifyCodeState(id: string): Promise<VerifyCodeMeta> {
  return (await verifyCodeJson(`/verify-code/${encodeURIComponent(id)}/state`)) as unknown as VerifyCodeMeta;
}

/** 提交验证码；`ok:false` 是业务结果（空验证码 / 已结束 / 正在提交） */
export async function verifyCodeSubmit(
  id: string,
  code: string,
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const r = await fetch(`${BASE}/verify-code/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return {
    ok: r.ok && j['ok'] === true,
    ...(typeof j['error'] === 'string' ? { error: String(j['error']) } : {}),
    ...(typeof j['message'] === 'string' ? { message: String(j['message']) } : {}),
  };
}

/** 取消（浮层关闭/ESC 必须调这个；否则 worker 会一直等到 60s 超时） */
export async function verifyCodeCancel(id: string): Promise<void> {
  await fetch(`${BASE}/verify-code/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => undefined);
}

/** 「换一张」：重新加载验证码地址（一次性验证码图） */
export async function verifyCodeRefresh(id: string): Promise<boolean> {
  const j = await verifyCodeJson(`/verify-code/${encodeURIComponent(id)}/refresh`, { method: 'POST' });
  return j['ok'] === true;
}


/**
 * **`#226`：把 `/api/run` 失败的「人话原因」拼进错误文本**（此前整条链路都丢掉了它）。
 *
 * 服务端已经给出了可读原因（`detail.input`，如「TLS 证书链无法验证（站点证书问题）」），
 * 但 `runAction` 只抛 `j.error`（形如 `NETWORK@request`）⇒ 界面上只剩一串标签，
 * 用户分不清是「域名失效」「超时」还是「证书链不完整」—— 而**后者浏览器能开、引擎打不开**，
 * 差别全在 `detail.input` 里。这条对**所有错误类别**生效（不是给某一个源打补丁）。
 */
/** 导出只为可测（纯函数，无副作用）；调用方仍走 `runAction` */
export function describeRunError(j: unknown, status: number): string {
  const obj = (j ?? {}) as Record<string, unknown>;
  const tag = String(obj.error ?? status);
  const detail = (obj.detail ?? {}) as Record<string, unknown>;
  const reason = typeof detail.input === 'string' ? detail.input.trim() : '';
  if (!reason || tag.includes(reason)) return tag;
  // 证书类：补一句用户能懂的解释。★ 不做「忽略证书校验」的开关 —— 那是安全妥协
  // （Legado 上游也没有），站点自己在 nginx 上补中间证书才是正解。
  const hint = /证书|certificate|TLS|SSL/i.test(reason)
    ? '（站点证书链不完整：浏览器会自动补全缺失的中间证书，引擎不做补全 ⇒ 浏览器能开、这里打不开。属站点侧问题）'
    : '';
  return `${tag} · ${reason}${hint}`;
}

/**
 * `#642`（`#11`）：`/api/run` 响应带 `netChallenge` —— **本轮撞了挑战/拦截页且没能过盾**。
 *
 * 为什么必须有这条提示：站点拦截页没有正文选择器 ⇒ 引擎解析出 0 条 ⇒ 旧实现前后端
 * 都一声不响，用户只能得出「这个源废了」。服务端若开得出验证窗，前端会先弹浮层让他过；
 * **开不出窗**（本机没有完整 Chrome / 起浏览器失败）时，至少要说清是「站点要求验证」。
 */
function showNetChallengeNotice(j: unknown): void {
  // P0：形状来自契约层（`RunDiagnostics`），服务端写这字段时用同一份声明 ⇒ 改名两侧一起红
  const c = (j as RunDiagnostics | null)?.netChallenge;
  if (!c || !c.count) return;
  const host = (() => {
    const u = (c.urls ?? [])[0];
    if (!u) return '';
    try {
      return new URL(u).host;
    } catch {
      return String(u).slice(0, 40);
    }
  })();
  androidToast(
    `⚠️ 站点要求过验证（${c.via ?? '挑战/拦截页'}${host ? ` · ${host}` : ''}）——` +
      `本次没拿到正文，所以列表是空的。到源管理里对该源点「登录」过一次验证即可。`,
  );
}

/**
 * `#152`：`/api/run` 响应带 `netTruncated`（本次请求期间有**文本**响应被体积护栏截断）时，
 * 用 Android 风格 Toast 如实提示 —— 让「目录少一截 / 正文缺后半段 / 列表空」
 * 与「站点返回空 / 源失效」在用户面前**分得开**（此前只有服务端 console.warn，用户看不到）。
 *
 * 为什么放 API 层：`runAction` 是全应用唯一的行动入口（与 {@link showRunToasts} 同理），
 * 一处覆盖发现/搜索/详情/目录/正文/播放全部入口。
 *
 * 为什么用 Toast 而不是常驻横幅：截断是**低频事件**（>20MB 的响应才会触发），
 * Toast 足以解释「这次为什么怪」；详情/目录的**空态**另有常驻提示（ReaderOverlay 的 tocEmptyHint）。
 */
function showNetTruncatedNotice(j: unknown): void {
  const t = (j as RunDiagnostics | null)?.netTruncated;
  if (!t || !t.count) return;
  const hosts = [...new Set((t.urls ?? []).map((u) => {
    try { return new URL(u).host; } catch { return u; }
  }))];
  androidToast(`⚠️ ${t.count} 个响应被体积护栏截断（${hosts.join('、') || '详见服务端日志'}）——内容可能不完整`);
}

/**
 * 展示 `/api/run` 响应里**源脚本**弹出的 toast（`java.toast` / `java.longToast`）。
 *
 * 为什么放在 API 层、而不是各个页面自己处理：`runAction` 是**全应用唯一的行动入口**
 * （发现页 / 搜索 / 详情 / 目录 / 正文 / 播放都走它）—— 放这里一处即覆盖所有入口，
 * 以后新增页面也自动生效，不必依赖「记得加一行」。
 *
 * 为什么必须做：很多源的反馈**只有 toast**（动作不改任何字段），旧实现服务端静默丢弃
 * ⇒ 用户点按钮「毫无反应」，误以为功能坏了。等价于 Legado App 里的原生 Toast。
 */
function showRunToasts(j: unknown): void {
  const list = (j as RunDiagnostics | null)?.toasts;
  if (!Array.isArray(list)) return;
  /**
   * **逐条弹**（源脚本自己弹的每一条都保留 —— 用户 2026-10-15 口径：「按原正常 toast 通路走」）。
   *
   * ⚠️ 曾试过「一批只弹最后一条」（对齐上游 `ToastUtils.toastOnUi` 的 `toast?.cancel()` 语义），
   * 但那样会把**错误信息**吞掉（用户实测点「发布页」时真正要看的是前面那条校验/密钥提示）
   * ⇒ 已回滚，回到逐条展示；`android-toast.ts` 自带的「连续重复去重 + 同屏最多 3 条」足以防刷屏。
   */
  for (const t of list) {
    const s = String(t ?? '').trim();
    if (s) androidToast(s);
  }
}

export async function createSource(
  raw: unknown,
  preferred?: string,
): Promise<{ id: string; kind: string; name?: string }> {
  const url = preferred && preferred !== 'auto'
    ? `${BASE}/sources?preferred=${encodeURIComponent(preferred)}`
    : `${BASE}/sources`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(raw),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

// ---- 在线校验（复刻 Legado 书源校验） ----
/* `#1057` 验证/体检的形状已收进契约层（见文件头的 re-export） */

/**
 * 逐字读取 SSE 帧（`event:` + `data:`），一次 `read` 可能带多帧 / 半帧。
 * `#695` 从 `runDetailStream` 里抽出来复用 —— 两处各写一份迟早只在一处修 bug。
 */
export async function readSse(
  res: Response,
  onEvent: (event: string, data: Record<string, unknown>) => void,
): Promise<void> {
  if (!res.body) throw new Error(`SSE 响应没有 body（${res.status}）`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let cut = buf.indexOf('\n\n');
    while (cut >= 0) {
      const frame = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      let event = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (data) onEvent(event, JSON.parse(data) as Record<string, unknown>);
      cut = buf.indexOf('\n\n');
    }
    if (done) break;
  }
}

/**
 * `#695` **流式全链试跑**：每落一段立刻回调，跑完返回完整结论。
 *
 * 一次性接口（`verifySource`）在发现链上要等 10~21s，界面期间只有「正在跑…」；
 * 这个接口把 `hub.verifySource` 的 `onStage` 转成 SSE，前端边跑边渲染时间轴。
 */
export async function verifySourceStream(
  id: string,
  opts: VerifyOpts = {},
  onStage?: (stage: VerifyStageKey, stageResult: VerifyStage) => void,
  /** `#696` 调试信息流（对齐 Legado `Debug.log`）：服务端逐行推，这里逐行回调 */
  onLog?: (line: VerifyLogLine) => void,
  /**
   * `#697` **中断信号**：换源/关页/再点一次试跑 ⇒ abort。
   * 断开连接会让服务端 `ac.abort()`，把中断一路透传到引擎抓取（不是只停前端渲染）。
   */
  signal?: AbortSignal,
): Promise<VerifyOutcome> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/verify/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(opts),
    ...(signal ? { signal } : {}),
  });
  if (!r.ok) {
    // 路由层面的错误（源不存在等）还是普通 JSON
    let msg = String(r.status);
    try {
      const j = (await r.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      /* 非 JSON 就报状态码 */
    }
    throw new Error(msg);
  }
  let outcome: VerifyOutcome | null = null;
  await readSse(r, (event, data) => {
    if (event === 'log') {
      const line = data as unknown as VerifyLogLine;
      if (typeof line?.msg === 'string') onLog?.(line);
    } else if (event === 'stage') {
      const stage = String(data['stage'] ?? '') as VerifyStageKey;
      if (!stage) return;
      const { stage: _s, ...rest } = data as unknown as { stage?: string } & VerifyStage;
      onStage?.(stage, rest as VerifyStage);
    } else if (event === 'done') {
      outcome = data as unknown as VerifyOutcome;
    } else if (event === 'error') {
      throw new Error(String(data['message'] ?? '流式校验失败'));
    }
  });
  if (!outcome) throw new Error('流式校验结束但没有 done 帧');
  return outcome;
}

/**
 * `#692` 全链试跑（规则工坊右栏）：
 *  · `checkSearch`/`checkDiscovery` 二选一 ⇒ 一次只跑一条链（搜索全链 / 发现全链）；
 *  · `checkDiscoveryDeep` 让发现链继续走 详情→目录→正文；
 *  · `explorePick` 指定发现分类（点哪个胶囊跑哪条）。
 */
export async function verifySource(id: string, opts: VerifyOpts = {}): Promise<VerifyOutcome> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function verifyBatch(
  opts: { limit?: number; concurrency?: number; keyword?: string; kind?: string; markOnError?: boolean } = {},
): Promise<{ total: number; results: Array<{ id: string; outcome: VerifyOutcome }> }> {
  const r = await fetch(`${BASE}/sources/verify-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(opts),
  });
  return r.json();
}

/* ---------------------------------------------------------------- `B6` 书源体检 */

export async function startHealthCheck(opts: HealthCheckOpts = {}): Promise<HealthCheckStartResult> {
  const r = await fetch(`${BASE}/sources/health/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function getHealthJob(jobId: string): Promise<HealthJob> {
  const r = await fetch(`${BASE}/sources/health/jobs/${encodeURIComponent(jobId)}`);
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function cancelHealthJob(jobId: string): Promise<HealthJob> {
  const r = await fetch(`${BASE}/sources/health/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function getSourceHealth(): Promise<Array<SourceHealth & { id: string }>> {
  const r = await fetch(`${BASE}/sources/health`);
  const j = await r.json();
  return (j.results ?? []) as Array<SourceHealth & { id: string }>;
}

// ---- 导入源（格式识别 + 预览 + 提交）：解析在服务端做一份权威实现 ----
/*
 * P0（解耦加固）：这一簇形状已收进契约层（`SourceImport*` 前缀 —— 契约里 `ImportResult`
 * 已被「用户数据快照导入」占用，见 `contract/api.ts` 的注释）。
 * 这里保留**本文件的历史名字**做别名，`views/components` 的 import 路径与名字全都不用改；
 * 服务端 `/api/sources/import*` 与 `@yuedu/facade` 的解析层用的是同一份声明。
 */
export type ImportFormat = SourceImportFormat;
export type ImportFormatHint = SourceImportFormatHint;
export type ImportLivePlaylist = SourceImportLivePlaylist;
export type ImportPreviewItem = SourceImportPreviewItem;
/** `/api/sources/import-preview` 的响应（解析结果 + 原文字节数） */
export type ImportPreview = SourceImportPreviewResponse;
export type ImportLiveItem = SourceImportLiveItem;
export type ImportTriageCount = SourceImportTriage;

/* `#1056` 本地包/蜘蛛资产的形状已收进契约层（见文件头的 re-export） */

/** `#891` B3：上传本地包 zip（浏览器读成 base64，服务端解包并挑主配置） */
export async function installTvboxPackage(
  name: string,
  zipBase64: string,
): Promise<TvboxPackageInstallResult> {
  const r = await fetchOrExplain(`${BASE}/tvbox/package`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, zipBase64 }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as TvboxPackageInstallResult;
}

/** `#891` B3：改选包内另一份配置 */
export async function getTvboxPackageConfig(id: string, configPath: string): Promise<TvboxPackageConfigResult> {
  const r = await fetchOrExplain(`${BASE}/tvbox/package/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, path: configPath }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as TvboxPackageConfigResult;
}

/** `#891` B2：本地蜘蛛资产（.py/.js）导入结果 */

/**
 * `#891` B2：把选中的 `.py` / `.js` 蜘蛛文件交给服务端落盘并建源。
 * 不走「导入预览」——这类文件没有可预览的条目，落盘后源管理页自然会显示它们。
 */
export async function uploadTvboxAssets(
  files: Array<{ name: string; text: string }>,
): Promise<TvboxAssetUploadResult> {
  const r = await fetchOrExplain(`${BASE}/tvbox/assets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ files }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as TvboxAssetUploadResult;
}

/* `#1058` 导入输入/预览任务的形状已收进契约层（见文件头的 re-export） */

/**
 * 网络层失败的统一文案。
 *
 * 为什么需要：浏览器对「服务没响应」只抛一句 `TypeError: Failed to fetch`，
 * 用户看到「预览失败：Failed to fetch」完全无法判断原因（用户真实上报过这一幕：
 * 当时桌面端服务因内存溢出崩了，导入按钮点不动）。这类失败与文件内容无关，
 * 必须说清「是连不上服务」并给出下一步动作。
 */
async function fetchOrExplain(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error('连不上后端服务：服务可能未启动或已崩溃。请确认服务在运行（大文件导入后建议看一眼服务日志）再重试');
  }
}

/** 预览（不写任何状态）：识别格式 / 解析条数 / 新增·重复·错误统计 */
export async function importPreview(body: ImportInput): Promise<ImportPreview> {
  const r = await fetchOrExplain(`${BASE}/sources/import-preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) {
    // `#891` 「线路导航页」：错误里带结构化候选，供导入对话框渲染成可点击的线路卡片
    const cands = Array.isArray((j as { navCandidates?: unknown }).navCandidates)
      ? ((j as { navCandidates: string[] }).navCandidates as string[])
      : undefined;
    const err = new Error(String(j.error ?? r.status)) as Error & { navCandidates?: string[] };
    if (cands?.length) err.navCandidates = cands;
    throw err;
  }
  return j as ImportPreview;
}

/** 导入提交结果（同步协议与 `D5` 异步 job 的 `result` 同一形状） */
export type ImportResult = SourceImportResult;
/** `D5` 导入进度：失败行带**原始行下标**（前端「重试失败行」按它二次提交） */
export type ImportJobFailedRow = SourceImportJobFailedRow;
/** `D5` `GET /api/sources/import/:jobId` 响应 */
export type ImportJobProgress = SourceImportJobProgress;

/**
 * `#1052` TVBox 网盘（Cookie / 扫码登录 / 转存清理）的形状统一在 `@yuedu/core/contract`，
 * 这里只 re-export —— 原来这些 interface 在本文件里，和 `apps/server/src/tvbox-*.ts` 各写一份，
 * 已经漂过一次（服务端 `PanLoginState.savedAt` 前端没有）。
 */
export type {
  PanCleanupResult,
  PanCookies,
  PanHarvestResult,
  PanLoginStartResult,
  PanLoginState,
  PanPlatform,
  TvboxCookies,
} from '@yuedu/core/contract';

export async function getTvboxCookies(): Promise<TvboxCookies> {
  try {
    const r = await fetchOrExplain(`${BASE}/tvbox/cookies`, { method: 'GET' });
    if (!r.ok) return { global: '', bySite: {}, byPan: {} };
    const j = (await r.json()) as Partial<TvboxCookies>;
    return { global: String(j.global ?? ''), bySite: j.bySite ?? {}, byPan: j.byPan ?? {} };
  } catch {
    return { global: '', bySite: {}, byPan: {} };
  }
}

export async function saveTvboxCookies(data: TvboxCookies): Promise<TvboxCookies> {
  const r = await fetchOrExplain(`${BASE}/tvbox/cookies`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  const j = (await r.json()) as TvboxCookies & { ok?: boolean };
  if (!r.ok) throw new Error(String((j as { error?: string }).error ?? r.status));
  return { global: String(j.global ?? ''), bySite: j.bySite ?? {}, byPan: j.byPan ?? {} };
}

/**
 * `#896` 网盘扫码登录（PC 端等效实现）。
 *
 * 三步循环：`start` 弹浏览器 → 用户手机扫码 → `harvest` 读 cookie 存盘。
 * 这里只做薄封装，语义全在服务端 `tvbox-pan-login.ts`。
 */
// `#955` 增加 115 与阿里云盘（`PanPlatform` 现在只在契约里定义，见上面的 re-export）

export async function startPanLogin(platform: PanPlatform): Promise<{ ok: boolean; error?: string; label?: string }> {
  const r = await fetchOrExplain(`${BASE}/tvbox/pan-login/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform }),
  });
  const j = (await r.json()) as { ok?: boolean; error?: string; label?: string };
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return { ok: Boolean(j.ok), label: j.label };
}

export async function panLoginStatus(platform: PanPlatform): Promise<PanLoginState | null> {
  try {
    const r = await fetchOrExplain(`${BASE}/tvbox/pan-login/status?platform=${platform}`, { method: 'GET' });
    if (!r.ok) return null;
    return (await r.json()) as PanLoginState;
  } catch {
    return null;
  }
}

export async function harvestPanLogin(platform: PanPlatform): Promise<PanHarvestResult> {
  const r = await fetchOrExplain(`${BASE}/tvbox/pan-login/harvest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform }),
  });
  const j = (await r.json()) as PanHarvestResult;
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

/**
 * `#944` **清除网盘登录**（换账号入口）。服务端会：关窗 + 删浏览器 profile + 从 `byPan` 删除并落盘。
 * 只关窗不清 cookie 的话，换账号会「看着重新扫了码，存的还是旧账号」。
 */
export async function closePanLogin(platform: PanPlatform): Promise<void> {
  await fetchOrExplain(`${BASE}/tvbox/pan-login?platform=${platform}`, { method: 'DELETE' });
}

/**
 * `#912` 网盘转存临时文件清理（播放结束/失败后调用）。
 *
 * 服务端只删网盘 `/TV` 里**早于时间窗**的视频，并保留最新一个 ⇒
 * 刚转存的这一集（30 分钟内）不会被删，失败重试/续播不受影响。
 * 这里只做薄封装，判据全在 `apps/server/src/tvbox-pan-cleanup.ts`。
 * 形状 `PanCleanupResult` 见上面的 re-export（`#1052` 之后只在契约里定义）。
 */

export async function cleanupPanTemp(platform: PanPlatform, minAgeMinutes = 30): Promise<PanCleanupResult[]> {
  const r = await fetchOrExplain(`${BASE}/tvbox/pan-cleanup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform, minAgeMinutes }),
  });
  const j = (await r.json()) as { ok?: boolean; results?: PanCleanupResult[] };
  return j.results ?? [];
}

/** TVBox 外部解析接口（`#891`）：用户自备；空串 = 关闭 */
export async function getTvboxParse(): Promise<{ parseUrl: string }> {
  try {
    const r = await fetchOrExplain(`${BASE}/tvbox/parse`, { method: 'GET' });
    if (!r.ok) return { parseUrl: '' };
    return (await r.json()) as { parseUrl: string };
  } catch {
    return { parseUrl: '' };
  }
}

export async function saveTvboxParse(parseUrl: string): Promise<{ ok: boolean; parseUrl: string }> {
  const r = await fetchOrExplain(`${BASE}/tvbox/parse`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ parseUrl }),
  });
  const j = (await r.json()) as { ok?: boolean; parseUrl?: string; detail?: string; error?: string };
  if (!r.ok) throw new Error(String(j.detail ?? j.error ?? r.status));
  return { ok: true, parseUrl: String(j.parseUrl ?? '') };
}

/** 导入预览 job（`#891`）：多仓展开可能近百秒，用它拿到「已展开 n/m」 */
export type PreviewJob = ImportPreviewJob;

export async function startPreviewJob(body: ImportInput): Promise<string> {
  const r = await fetchOrExplain(`${BASE}/sources/import-preview-job`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = (await r.json()) as { id?: string; error?: string };
  if (!r.ok || !j.id) throw new Error(String(j.error ?? r.status));
  return j.id;
}

export async function getPreviewJob(id: string): Promise<PreviewJob> {
  const r = await fetchOrExplain(`${BASE}/sources/import-preview-job/${encodeURIComponent(id)}`, { method: 'GET' });
  const j = (await r.json()) as PreviewJob & { error?: string };
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function getImportJob(jobId: string): Promise<ImportJobProgress> {
  const r = await fetchOrExplain(`${BASE}/sources/import/${encodeURIComponent(jobId)}`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as ImportJobProgress;
}

/**
 * `D5` 提交导入：走**异步 job**（立即拿 jobId，轮询进度），提交后消费进度。
 *
 * ★ 兼容旧服务端：响应里没有 `jobId`（老 bundle 还没重打）就按原来的同步结果直接返回，
 * 不会因为协议升级把「导入」变成不可用。
 */
export async function importCommit(
  body: ImportInput & { dedupe?: 'skip' | 'overwrite'; selectedRows?: number[] },
  onProgress?: (p: ImportJobProgress) => void,
): Promise<ImportResult> {
  const r = await fetchOrExplain(`${BASE}/sources/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, async: true }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  if (typeof j?.jobId !== 'string') return j as ImportResult; // 旧服务端：同步协议
  let p: ImportJobProgress;
  for (;;) {
    p = await getImportJob(j.jobId as string);
    onProgress?.(p);
    if (p.state === 'error') throw new Error(p.error ?? '导入失败');
    if (p.state === 'done') break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (!p.result) throw new Error('导入任务已结束但没有结果（请查看服务端日志）');
  return p.result;
}

// ---- `B21` 源订阅：远程源列表地址簿（更新永远走导入源的强制预览） ----
/* `#1055` 地址簿/订阅/启用结果的形状已收进契约层（见文件头的 re-export） */

export async function getSourceSubscriptions(): Promise<SourceSubscription[]> {
  const r = await fetchOrExplain(`${BASE}/source-subscriptions`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return (j.items ?? []) as SourceSubscription[];
}

export async function putSourceSubscriptions(items: SourceSubscription[]): Promise<SourceSubscription[]> {
  const r = await fetchOrExplain(`${BASE}/source-subscriptions`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return (j.items ?? []) as SourceSubscription[];
}

// ---- `#918` TVBox 订阅链接：源管理 →「导入源」→ TVBox 站点源（独立地址簿） ----

/**
 * `#937` 导入一条地址：不做站源预览，只把仓存进列表（多仓自动拆成多个单仓）。
 * 同一地址已存在时服务端返回 409，这里抛出错误文案。
 */
export async function importTvboxSubscription(body: {
  name?: string;
  url: string;
}): Promise<TvboxSubscriptionImportResult> {
  const r = await fetchOrExplain(`${BASE}/tvbox/subscriptions/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as TvboxSubscriptionImportResult;
}
export async function getTvboxSubscriptions(): Promise<TvboxSubscriptionsPayload> {
  const r = await fetchOrExplain(`${BASE}/tvbox/subscriptions`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return {
    items: (j.items ?? []) as TvboxSubscription[],
    active: (j.active ?? null) as TvboxActiveRepo | null,
  };
}

/**
 * `#937` 启用前预览：展开仓内所有线路，逐站标出「新增 / 重复 / 更新」，不写库。
 */
export async function previewActivateTvboxSubscription(id: string): Promise<TvboxActivatePreview> {
  const r = await fetchOrExplain(`${BASE}/tvbox/subscriptions/${encodeURIComponent(id)}/activate-preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as TvboxActivatePreview;
}

/**
 * `#919` 启用一条订阅（点击订阅项）。
 * 仓内所有线路按线路名分组导入；成功后清理上一仓的源。
 */
export async function activateTvboxSubscription(id: string): Promise<TvboxActivationResult> {
  const r = await fetchOrExplain(`${BASE}/tvbox/subscriptions/${encodeURIComponent(id)}/activate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  const j = await r.json();
  if (!r.ok) {
    const detail = Array.isArray(j.lines) && j.lines.length
      ? `（${j.lines.map((x: TvboxActivationLine) => `${x.name}：${x.error ?? '无站点'}`).join('；')}）`
      : '';
    throw new Error(String(j.error ?? r.status) + detail);
  }
  return j as TvboxActivationResult;
}

export async function putTvboxSubscriptions(items: TvboxSubscription[]): Promise<TvboxSubscription[]> {
  const r = await fetchOrExplain(`${BASE}/tvbox/subscriptions`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return (j.items ?? []) as TvboxSubscription[];
}

// ---- `#914` 直播 / IPTV：TVBox `lives` 导入后的清单与频道播放列表 ----
/**
 * `#1051` 直播簇的形状**只在** `@yuedu/core/contract` 里声明（服务端同一份），这里只做别名 re-export：
 * 调用方的 `import type { LiveXxx } from '../api'` 一行都不用改。
 */
export type {
  LiveCatchupInfo,
  LiveChannelItem,
  LiveEpgProgram,
  LiveEpgResult,
  LiveEpgSlot,
  LiveGroupItem,
  LivePlaylistResult,
  LiveSourceImportResult,
  LiveSourceItem,
  EpgSourceItem,
  EpgSourcesResult,
} from '@yuedu/core/contract';

/** `#920` 导入直播源：在线链接（服务端抓取并保存快照）或本地文件（传文本或原始字节） */
export async function importLiveSource(body: {
  name?: string;
  url?: string;
  text?: string;
  /** `#935` base64 编码的文件字节：本地 GBK / gzip 清单由服务端统一解码 */
  bytes?: string;
  group?: string;
  ua?: string;
  epg?: string;
  sourceName?: string;
  /** `#940` 在线链接导入时直接存为本地副本 */
  localCopy?: boolean;
}): Promise<LiveSourceImportResult> {
  const r = await fetchOrExplain(`${BASE}/live/sources`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as LiveSourceImportResult;
}

/** `#920` 编辑直播源（本地源地址只读） */
export async function updateLiveSource(
  id: string,
  patch: { name?: string; url?: string; group?: string | null; ua?: string | null; epg?: string | null },
): Promise<LiveSourceItem> {
  const r = await fetchOrExplain(`${BASE}/live/sources/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j.source as LiveSourceItem;
}

/** `#940` 把在线直播源存为本地副本（之后优先加载本地清单） */
export async function saveLiveSourceLocal(id: string): Promise<LiveSourceItem> {
  const r = await fetchOrExplain(`${BASE}/live/sources/${encodeURIComponent(id)}/local`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j.source as LiveSourceItem;
}

/** `#940` 删除直播源的本地副本（保留源，回到在线拉取） */
export async function deleteLiveSourceLocal(id: string): Promise<LiveSourceItem> {
  const r = await fetchOrExplain(`${BASE}/live/sources/${encodeURIComponent(id)}/local`, { method: 'DELETE' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j.source as LiveSourceItem;
}

/** `#920` 复制直播源（快照一并复制，id 独立） */
export async function copyLiveSource(id: string): Promise<LiveSourceItem> {
  const r = await fetchOrExplain(`${BASE}/live/sources/${encodeURIComponent(id)}/copy`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j.source as LiveSourceItem;
}

export async function getLiveSources(): Promise<LiveSourceItem[]> {
  const r = await fetchOrExplain(`${BASE}/live/sources`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return (j.items ?? []) as LiveSourceItem[];
}

/**
 * `#925` 拉直播清单。`merge` 默认开启（服务端同组同名频道归并成多线路）；
 * 关闭时每个频道条目独立返回。
 */
export async function getLivePlaylist(id: string, refresh = false, merge = true): Promise<LivePlaylistResult> {
  const params = new URLSearchParams();
  if (refresh) params.set('refresh', '1');
  if (!merge) params.set('merge', '0');
  const qs = params.toString();
  const r = await fetchOrExplain(
    `${BASE}/live/playlist/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`,
    { method: 'GET' },
  );
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as LivePlaylistResult;
}

export async function deleteLiveSource(id: string): Promise<void> {
  const r = await fetchOrExplain(`${BASE}/live/sources/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(String((j as { error?: string }).error ?? r.status));
  }
}

/** `#914` EPG 节目 / 槽位 / 结果 —— 形状见 `@yuedu/core/contract`（上面已统一 re-export） */

/**
 * 取某直播源当前/下一档节目。节目单缺失或解析失败时服务端返回 `available:false`，
 * 前端静默忽略即可（**不影响播放**）。
 */
export async function getLiveEpg(
  sourceId: string,
  channels: Array<{ name?: string; tvgId?: string }>,
  /** `#914` 清单头 EPG（`source.epg` 缺失时服务端优先用缓存，这里作为兜底） */
  epg?: string,
  /** `#914` `schedule:true` 时返回当天完整节目（整日时间轴）；默认只回当前/下一档 */
  options?: { schedule?: boolean },
): Promise<LiveEpgResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg/${encodeURIComponent(sourceId)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channels, ...(epg ? { epg } : {}), ...(options?.schedule ? { schedule: true } : {}) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as LiveEpgResult;
}

/* ─────────── `#921`/`#924` 自定义 EPG 源地址簿（可多条启用，列表顺序 = 优先级） ─────────── */
/* `#1051` `EpgSourceItem` / `EpgSourcesResult` 已在上面和其它直播类型一起 re-export */

export async function getEpgSources(): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

export async function addEpgSource(body: { name?: string; url: string }): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

export async function updateEpgSource(
  id: string,
  patch: { name?: string; url?: string },
): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

export async function copyEpgSource(id: string): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources/${encodeURIComponent(id)}/copy`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

export async function activateEpgSource(id: string): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources/${encodeURIComponent(id)}/activate`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

export async function deactivateEpgSource(id: string): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources/${encodeURIComponent(id)}/deactivate`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

/** 调整已启用源之间的优先级（列表顺序） */
export async function moveEpgSource(id: string, direction: 'up' | 'down'): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources/${encodeURIComponent(id)}/move`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ direction }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

export async function deleteEpgSource(id: string): Promise<EpgSourcesResult> {
  const r = await fetchOrExplain(`${BASE}/live/epg-sources/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as EpgSourcesResult;
}

/** `#266` 净化规则导入预览（服务端只负责「text 直传 / URL 抓取」+ 调 core 的解析纯函数） */
export async function replaceRuleImportPreview(body: { text?: string; url?: string }): Promise<ReplaceRuleImportPreview> {
  const r = await fetchOrExplain(`${BASE}/user/replace-rules/import-preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as ReplaceRuleImportPreview;
}

/* ═══════════════ `#208` ⑤ UI 集成：源分享口令 + WebDAV 同步 ═══════════════
 *
 * 这里**只放薄封装**：所有形状都是照服务端实际响应写的（不是照想象写的）。
 * 三处「失败也回 200」的端点（直链测试 / WebDAV 测试 / 分享结果分类）在下面
 * 都有各自的 `ok:false` 判别联合 —— 别把它们改成 throw，否则「密码不对」
 * 与「服务没启动」在界面上会变成同一句红字。
 */

/** 直链上传规则（上游 `Rule` 的字段名一字不差，供与手机端粘贴互通） */
export type { DirectLinkUploadRule };

/* `#1054` 直链/分享/系统代理的形状已收进契约层（见文件头的 re-export） */

export async function getDirectLinkState(): Promise<DirectLinkState> {
  const r = await fetchOrExplain(`${BASE}/share/direct-link`, { method: 'GET' });
  return (await r.json()) as DirectLinkState;
}

/**
 * 保存自定义规则。两种入口：
 *  · `{ paste }` —— 界面「粘贴规则」：容忍 `//` 注释与尾逗号（服务端 `parseJsonLoose`）；
 *  · `{ rule }` —— 直接给一整个规则对象（如从内置 3 条里选一条改）。
 * ⚠️ 粘贴内容里**多条规则会被拒**（要用户只留一条）—— 错误信息由服务端给。
 */
export async function putDirectLinkRule(body: { paste: string } | { rule: DirectLinkState['rule'] }): Promise<DirectLinkState> {
  const r = await fetchOrExplain(`${BASE}/share/direct-link`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j as DirectLinkState;
}

/** 删除自定义规则 ⇒ 回落内置第 1 条 */
export async function resetDirectLinkRule(): Promise<DirectLinkState> {
  const r = await fetchOrExplain(`${BASE}/share/direct-link`, { method: 'DELETE' });
  return (await r.json()) as DirectLinkState;
}

/**
 * 「测试」上传（用 `test.json` + `{}` 真发一次）。
 * ★ 失败**也回 200**：`{ ok:false, error }` —— 语义是「报告结果」而不是「提交失败」。
 */
export async function testDirectLink(rule?: DirectLinkState['rule']): Promise<DirectLinkTestOutcome> {
  const r = await fetchOrExplain(`${BASE}/share/direct-link/test`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(rule ? { rule } : {}),
  });
  const j = await r.json();
  if (!r.ok) return { ok: false, error: String(j.message ?? j.error ?? r.status) };
  return j as DirectLinkTestOutcome;
}

/**
 * 分享失败的**分类**（界面据此给不同文案，别塌成一句「分享失败」）：
 *  · `notfound`     源不存在（404）
 *  · `empty`        源内容为空（400）
 *  · `unshareable`  网盘地址编不成口令（409）—— ★ **仍带 downloadUrl**，白上传了也要把链接交给用户
 *  · `upload`       上传本身失败（502），`message` 里有网盘原话
 *  · `network`      连不上本机服务
 */
export async function shareSourcePassphrase(id: string): Promise<SharePassphraseOutcome> {
  try {
    const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}/share-passphrase`, { method: 'POST' });
    const j = (await r.json()) as Record<string, unknown>;
    if (r.ok) return { ok: true, value: j as unknown as SharePassphraseResult };
    const kind = String(j['kind'] ?? '');
    const mapped = kind === 'unshareable' ? 'unshareable' : kind === 'empty' ? 'empty' : kind === 'upload' ? 'upload' : 'notfound';
    return {
      ok: false,
      kind: mapped,
      message: String(j['detail'] ?? j['message'] ?? j['error'] ?? r.status),
      ...(typeof j['downloadUrl'] === 'string' ? { downloadUrl: j['downloadUrl'] } : {}),
    };
  } catch {
    return { ok: false, kind: 'network', message: '连不上后端服务：服务可能未启动或已崩溃' };
  }
}

/* ---------------- WebDAV ---------------- */

/* `#1053` 配置/状态形状已收进契约层（`WebDavPublicConfig` / `WebDavState`，见文件头的 re-export） */

/* `#386` 引擎系统代理（设置页「服务与网络」） */

export async function getNetworkProxy(): Promise<NetworkProxyState> {
  const r = await fetchOrExplain(`${BASE}/network-proxy`, { method: 'GET' });
  return (await r.json()) as NetworkProxyState;
}

/** 保存并即时生效；服务端对非法 URL 回 400（`detail` 是人话）。 */
export async function putNetworkProxy(body: NetworkProxyState): Promise<NetworkProxyState> {
  const r = await fetchOrExplain(`${BASE}/network-proxy`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await r.json()) as NetworkProxyState;
}

export async function getWebDav(): Promise<WebDavState> {
  const r = await fetchOrExplain(`${BASE}/webdav`, { method: 'GET' });
  return (await r.json()) as WebDavState;
}

/**
 * 保存配置。
 * ★ 服务端的空密码保护：`password` 为空且**已有配置** ⇒ 沿用旧密码。
 *   所以界面回显密码为空时直接原样 PUT 也不会把密码冲掉（用户只改开关是安全的）。
 */
export async function putWebDav(
  body: { config?: Partial<WebDavPublicConfig>; syncProgress?: boolean; backupKeep?: number },
): Promise<WebDavState> {
  const r = await fetchOrExplain(`${BASE}/webdav`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j as WebDavState;
}

export async function deleteWebDav(): Promise<WebDavState> {
  const r = await fetchOrExplain(`${BASE}/webdav`, { method: 'DELETE' });
  return (await r.json()) as WebDavState;
}

/** 测试连接：★ 失败**也回 200**（`{ok:false,kind,detail}`）——「密码不对」与「连不上」要分得开 */
export async function testWebDav(config?: Partial<WebDavPublicConfig>): Promise<WebDavCheckOutcome> {
  const r = await fetchOrExplain(`${BASE}/webdav/test`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(config ? { config } : {}),
  });
  const j = await r.json();
  /**
   * ★ 4xx **不是**「连不上」而是「这份配置本身不成立」（字段缺失/格式不对）——
   * 归到 `unconfigured` 才能让界面说「账号密码还没填齐」，
   * 而不是冤枉 DNS/端口/证书（`#298` 实测踩过：密码被抹空时报的是「连不上这个地址」）。
   */
  if (!r.ok) return { ok: false, kind: 'unconfigured', detail: String(j.message ?? j.error ?? r.status) };
  return j as WebDavCheckOutcome;
}

/** 同步一次；`pullOnly` ⇒ 只拉不传（`?pull=1`） */
export async function syncWebDav(opts: { pullOnly?: boolean } = {}): Promise<WebDavSyncReport> {
  const r = await fetchOrExplain(`${BASE}/webdav/sync${opts.pullOnly ? '?pull=1' : ''}`, { method: 'POST' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j as WebDavSyncReport;
}

/** 列远端备份（**最新的在前**，界面直接照这个顺序显示，别自己再排） */
export async function listWebDavBackups(): Promise<WebDavBackupItem[]> {
  const r = await fetchOrExplain(`${BASE}/webdav/backups`, { method: 'GET' });
  const j = (await r.json()) as Partial<WebDavBackupsPayload> & { message?: string; error?: string };
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j.backups ?? [];
}

/**
 * 备份当前整库到云端（文件名按上游格式 `backup<yyyy-MM-dd>.zip` ⇒ **同一天会覆盖**）。
 *
 * `#621`：`options` 不传 ⇒ 服务端用默认勾选；`password` 只有在勾了
 * 「持久 Cookie」/「源变量」时才必需（服务端会以 400 拒绝并说明原因）。
 */
export async function webDavBackup(
  opts: { includeChapters?: boolean; options?: string[]; password?: string } = {},
): Promise<WebDavBackupResult> {
  const qs = opts.includeChapters && !opts.options ? '?chapters=1' : '';
  const body: Record<string, unknown> = {};
  if (opts.options) body.options = opts.options;
  if (opts.password) body.password = opts.password;
  const r = await fetchOrExplain(`${BASE}/webdav/backup${qs}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j as WebDavBackupResult;
}

/**
 * 取可勾选的备份内容清单。
 *
 * ★ 界面**不硬编码**这份清单：写死就是第二份真相源，加一项忘一处就少备份一类数据。
 * 读不到时调用方按「服务端默认」备份（不猜内容）。
 */
export async function getBackupOptions(): Promise<BackupOptionsPayload> {
  const r = await fetchOrExplain(`${BASE}/backup/options`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j as BackupOptionsPayload;
}

/* ------------------------------------------------------------------ *
 * 设置 → 数据备份：Legado 兼容 / 本仓完整（文件模式）
 * ------------------------------------------------------------------ */

/** 两种备份模式的勾选项（服务端下发，界面不写死） */
export async function getBackupModes(): Promise<BackupModesPayload> {
  const r = await fetchOrExplain(`${BASE}/backup/modes`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j as BackupModesPayload;
}

/** 上传备份 zip 做预检（只解析不写库） */
export async function inspectBackupZip(
  file: Blob,
  password?: string,
  options?: string[],
): Promise<BackupInspectResult> {
  const qs = options?.length ? `?options=${encodeURIComponent(options.join(','))}` : '';
  const r = await fetchOrExplain(`${BASE}/backup/inspect${qs}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      ...(password ? { 'x-backup-password': password } : {}),
    },
    body: file,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.detail ?? j.message ?? j.error ?? r.status));
  return j as BackupInspectResult;
}

/** 确认恢复（写库）。token 来自预检；密码只在预检时没带时才需要 */
export async function applyBackup(
  token: string,
  options?: string[],
  password?: string,
): Promise<Record<string, unknown>> {
  const r = await fetchOrExplain(`${BASE}/backup/apply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, ...(options ? { options } : {}), ...(password ? { password } : {}) }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.detail ?? j.message ?? j.error ?? r.status));
  return j as Record<string, unknown>;
}

/**
 * 导出备份 zip（`mode: 'legado' | 'full'`）。
 * `BackupExportResult` 是**客户端组装**的形态（服务端回 zip 字节 + 头），
 * 形状同样声明在契约层，与服务端那条路由同处一栏。
 */
export async function exportBackupZip(
  mode: BackupFormat,
  options: string[],
  password?: string,
): Promise<BackupExportResult> {
  const r = await fetchOrExplain(`${BASE}/backup/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode, options, ...(password ? { password } : {}) }),
  });
  if (!r.ok) {
    let detail = String(r.status);
    try {
      const j = await r.json();
      detail = String(j.detail ?? j.message ?? j.error ?? detail);
    } catch { /* 非 JSON */ }
    throw new Error(detail);
  }
  const blob = await r.blob();
  const cd = r.headers.get('content-disposition') ?? '';
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const fileName = m?.[1] ? decodeURIComponent(m[1]) : `yuedu-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  let stats: Record<string, unknown> = {};
  let warnings: string[] = [];
  const raw = r.headers.get('x-backup-stats');
  if (raw) {
    try {
      const j = JSON.parse(decodeURIComponent(raw)) as { stats?: Record<string, unknown>; warnings?: string[] };
      stats = j.stats ?? {};
      warnings = j.warnings ?? [];
    } catch { /* 忽略坏头 */ }
  }
  return { blob, fileName, stats, warnings };
}

/**
 * 从远端备份恢复（**破坏性**：走非累加管线，会覆盖现有数据）。
 *
 * `B7` ③ `mode`：
 *  - `overwrite`（默认，还原如初）：同主键用备份内容替换，备份里没有的本机记录保留；
 *  - `merge`：只补备份里缺失的部分，现有同主键记录一律不覆盖（跨设备合并用）。
 */
export async function webDavRestore(
  name: string, password?: string, mode: 'overwrite' | 'merge' = 'overwrite',
): Promise<WebDavRestoreResult> {
  const r = await fetchOrExplain(`${BASE}/webdav/restore?confirm=1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, ...(password ? { password } : {}), mode }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return j as WebDavRestoreResult;
}

/* ------------------------------------------------------------------ *
 * 书内备注 + 搜索历史（服务端，跨端可用）
 * ------------------------------------------------------------------ */

/* `#1059` 书内备注 / 搜索历史 / 资源缓存统计的形状已收进契约层（见文件头的 re-export） */

export async function getBookMemos(bookUrl?: string): Promise<BookMemo[]> {
  const qs = bookUrl ? `?bookUrl=${encodeURIComponent(bookUrl)}` : '';
  const r = await fetchOrExplain(`${BASE}/user/book-memos${qs}`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return (j.memos ?? []) as BookMemo[];
}

export async function saveBookMemo(memo: BookMemo): Promise<void> {
  const r = await fetchOrExplain(`${BASE}/user/book-memos`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(memo),
  });
  if (!r.ok) {
    let detail = String(r.status);
    try {
      const j = await r.json();
      detail = String(j.detail ?? j.message ?? j.error ?? detail);
    } catch { /* ignore */ }
    throw new Error(detail);
  }
}

export async function deleteBookMemo(time: number): Promise<boolean> {
  const r = await fetchOrExplain(`${BASE}/user/book-memos?time=${encodeURIComponent(String(time))}`, { method: 'DELETE' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return !!j.ok;
}

export async function getSearchHistory(limit = 20): Promise<SearchHistoryEntry[]> {
  const r = await fetchOrExplain(`${BASE}/user/search-history?limit=${limit}`, { method: 'GET' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return (j.history ?? []) as SearchHistoryEntry[];
}

/** 记录一次搜索（服务端累加 usage / 刷新 lastUseTime） */
export async function recordSearchHistory(word: string): Promise<SearchHistoryEntry | null> {
  const r = await fetchOrExplain(`${BASE}/user/search-history`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ word }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return (j.entry ?? null) as SearchHistoryEntry | null;
}

export async function deleteSearchHistory(word: string): Promise<boolean> {
  const r = await fetchOrExplain(`${BASE}/user/search-history?word=${encodeURIComponent(word)}`, { method: 'DELETE' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return !!j.ok;
}

export async function clearSearchHistory(): Promise<number> {
  const r = await fetchOrExplain(`${BASE}/user/search-history?all=1`, { method: 'DELETE' });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.message ?? j.error ?? r.status));
  return Number(j.cleared ?? 0);
}

/* ── `#965` 资源缓存（`#964` 的对外面板） ── */

export async function getAssetStats(): Promise<AssetStats> {
  const r = await fetchOrExplain(`${BASE}/assets/stats`, {});
  return (await r.json()) as AssetStats;
}

export async function setAssetTtl(ttlDays: number): Promise<{ ttlDays: number }> {
  const r = await fetchOrExplain(`${BASE}/assets/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ttlDays }),
  });
  const j = (await r.json()) as { ttlDays?: number; error?: string };
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return { ttlDays: Number(j.ttlDays ?? ttlDays) };
}

export async function cleanAssets(scope: 'all' | 'stale' | 'kind', kind?: string): Promise<AssetCleanResult> {
  const r = await fetchOrExplain(`${BASE}/assets/clean`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scope, ...(kind ? { kind } : {}) }),
  });
  return (await r.json()) as AssetCleanResult;
}
