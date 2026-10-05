// 与 Fastify 服务通信的薄封装（REST + SSE 流式聚合）

import { androidToast } from './android-toast';

export interface EngineInfo {
  kind: string;
  version: string;
  capabilities: string[];
}
export interface SrcState {
  enabled: boolean;
  searchEnabled: boolean;
  exploreEnabled: boolean;
}
export interface SourceInfo {
  id: string;
  kind: string;
  name?: string;
  state: SrcState;
  addedAt: number;
  group?: string;
  customOrder?: number;
  respondTime?: number;
  comment?: string;
  loginUrl?: string;
  /** 登录形态：none / url、config-url（打开登录页）/ js（执行脚本）/ ui（loginUi 表单） */
  loginKind?: string;
  loginNeedBrowser?: boolean;
  /** 是否已保存账号密码（免浏览器登录脚本用） */
  hasLoginInfo?: boolean;
  /** 是否具备发现能力（legado：有 exploreUrl/ruleExplore 规则；CMS 恒 true） */
  hasExplore?: boolean;
  /**
   * `#293` **是否具备搜索能力**（legado：`searchUrl` 或 `ruleSearch.searchUrl` 非空；
   * CMS/演示源恒 true）。判据与引擎取搜索模板的表达式逐字一致（服务端 `publicSource`）。
   *
   * ⚠️ 与 `state.searchEnabled` **正交**：`hasSearch` 是「**能不能**搜」（能力事实，
   * 源里没写搜索规则就是不能），`searchEnabled` 是「**要不要**搜」（用户开关）。
   * 源列表的「搜索」滑块以 `hasSearch` 为准（不能搜的源显示关闭且不可点），
   * 它与「启用」滑块（`enabled`）的口径一致：能力门 + 用户开关两层。
   */
  hasSearch?: boolean;
  /**
   * `#237` **源类型**（内容形态，**不是**引擎 kind）：文本 / 音频 / 图片 / 文件 / 视频。
   * 来自上游 `BookSource.bookSourceType`（服务端已按 `mapKind` 口径映射好）。
   * ⚠️ 与 `kind` 正交：`kind` = 引擎（legado/maccms/demo），`sourceType` = 内容形态。
   */
  sourceType?: 'text' | 'audio' | 'image' | 'file' | 'video';
  /**
   * `#238` **是否处于置顶态** —— 由服务端的置顶名单给出（`/api/sources` 每项都带）。
   *
   * ⚠️ **别再用 `customOrder` 猜**：多源置顶时好几个源的值都比别的小，
   * 「严格小于其余所有源」那种判据数学上只可能有一个成立（这正是 #238 修的缺陷）。
   */
  pinned?: boolean;
  lastUpdateTime?: number;
}

const BASE = '/api';

export async function getEngines(): Promise<EngineInfo[]> {
  const r = await fetch(`${BASE}/engines`);
  return r.json();
}

export interface SourcesPayload {
  sources: SourceInfo[];
  /** 被界面删掉、磁盘上仍有文件的源 id（可「恢复已删除」一键还原） */
  removed: string[];
}

export async function getSourcesPayload(kind?: string): Promise<SourcesPayload> {
  const url = kind ? `${BASE}/sources?kind=${encodeURIComponent(kind)}` : `${BASE}/sources`;
  const r = await fetch(url);
  const j = await r.json();
  return { sources: (j.sources ?? []) as SourceInfo[], removed: (j.removed ?? []) as string[] };
}

export async function getSources(kind?: string): Promise<SourceInfo[]> {
  return (await getSourcesPayload(kind)).sources;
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

/** `#269` 清空已删除列表（全部文件源都会被重新扫描回来） */
export async function clearRemoved(): Promise<{ cleared: number }> {
  const r = await fetch(`${BASE}/sources/clear-removed`, { method: 'POST' });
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

export interface ScanSummary {
  scanned: string[];
  ok: string[];
  failed: Record<string, string>;
}
export type EngineEvent =
  | { type: 'items'; sourceId: string; items: unknown[] }
  | { type: 'done'; sourceId: string; ok: boolean }
  | { type: 'trace'; sourceId: string; entry: unknown }
  /** 源脚本 `java.toast` / `java.longToast` 的原话（聚合搜索 SSE 事件流里逐条下发） */
  | { type: 'toast'; sourceId: string; text: string }
  | { type: 'scan'; scanned: string[]; ok: string[]; failed: Record<string, string> };

// ---- M5：源编辑 / 删除 / 批量校验 / 调试运行 ----

export interface ValidationIssue {
  level: string;
  path: string;
  message: string;
}
export interface ValidateSummary {
  total: number;
  okCount: number;
  failedCount: number;
  results: Array<{ id: string; kind: string; name?: string; ok: boolean; issues: ValidationIssue[] }>;
}

export async function updateSource(
  id: string,
  raw: unknown,
): Promise<{ id: string; kind: string; name?: string }> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(raw),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

export async function deleteSource(id: string): Promise<void> {
  const r = await fetch(`${BASE}/sources/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok) throw new Error('删除失败 ' + r.status);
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
): Promise<unknown> {
  // ★ `signal` 只给 fetch 用，**不能**进 body（JSON.stringify 会把它序列化成 `{}` 发给服务端）
  const { signal, ...bodyOpts } = opts;
  const r = await fetch(`${BASE}/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId, action, ...bodyOpts }),
    signal,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(describeRunError(j, r.status));
  showRunToasts(j);
  showNetTruncatedNotice(j);
  return j;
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
  const t = (j as { netTruncated?: { count?: number; urls?: string[] } } | null)?.netTruncated;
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
  const list = (j as { toasts?: unknown } | null)?.toasts;
  if (!Array.isArray(list)) return;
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
export interface VerifyOutcome {
  ok: boolean;
  message: string;
  respondTime: number;
  stages: Partial<Record<string, { ok: boolean; error?: string }>>;
}

export async function verifySource(id: string, opts: { keyword?: string; markOnError?: boolean } = {}): Promise<VerifyOutcome> {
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

// ---- 导入源（格式识别 + 预览 + 提交）：解析在服务端做一份权威实现 ----
export type ImportFormat = 'legado' | 'maccms';
export type ImportFormatHint = 'auto' | ImportFormat;

export interface ImportPreviewItem {
  id: string;
  kind: string;
  name: string;
  group?: string;
}
export interface ImportPreview {
  format: ImportFormat;
  /** 解析出的候选项总数 */
  parsedTotal: number;
  /** 可入库的新源 */
  valid: ImportPreviewItem[];
  /** 与现有源 id 重复的条目 */
  duplicates: Array<ImportPreviewItem & { existingName?: string }>;
  errors: Array<{ index: number; reason: string }>;
  /** 原文前 140 字符 */
  preview: string;
  bytes: number;
  rowCount: number;
  /** 预览提示（如超大合集只采样编译了前 N 条） */
  note?: string;
}

export interface ImportInput {
  /** 粘贴文本 / 上传文件内容；与 url 二选一（text 优先） */
  text?: string;
  /** 由**服务端**抓取（绕开浏览器 CORS） */
  url?: string;
  format?: ImportFormatHint;
  defaultGroup?: string;
}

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
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as ImportPreview;
}

export interface ImportResult {
  format: ImportFormat;
  parsedTotal: number;
  parseErrors: Array<{ index: number; reason: string }>;
  inserted: number;
  updated: number;
  skipped: number;
  failed: number;
  results: Array<{ id: string; ok: boolean; name?: string; error?: string; action?: 'inserted' | 'updated' | 'skipped' }>;
}

/** 提交导入（重复处理：跳过 / 覆盖） */
export async function importCommit(body: ImportInput & { dedupe?: 'skip' | 'overwrite' }): Promise<ImportResult> {
  const r = await fetchOrExplain(`${BASE}/sources/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j as ImportResult;
}

/** `#266` 净化规则导入预览（服务端只负责「text 直传 / URL 抓取」+ 调 core 的解析纯函数） */
export interface ReplaceRuleImportPreview {
  parsedTotal: number;
  rules: Array<Record<string, unknown>>;
  errors: Array<{ index: number; reason: string }>;
  preview: string;
  bytes: number;
}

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
