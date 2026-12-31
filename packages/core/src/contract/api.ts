/**
 * `/api/*` 的**请求 / 响应契约**（P0，见 `docs/ref/engine-frontend-decoupling-2026-12-12.md` §4）。
 *
 * ## 为什么这些类型在 core，而不是在 `apps/web/src/api.ts`
 * 它们描述的是**服务端与前端之间那一条 HTTP 通道上的形状**。放在 `apps/web` 里时，
 * 服务端（`apps/server`）够不着 ⇒ 只能各自手写一份 / 用 `unknown` 兜着 ⇒
 * 改一个字段名编译器不会报错（解耦文档 §2.1 记的正是这条）。
 *
 * 现在两侧都从 `@yuedu/core/contract` 取同一份声明：
 *  · 服务端（`apps/server/src/index.ts` 的 `publicSource` / `/api/media-resolve` …）用它们**标注返回值**；
 *  · 前端（`apps/web/src/api.ts`）用它们**标注响应**，并原样 re-export（调用方无感）。
 * ⇒ 任一侧把字段改名/删掉，`pnpm -r typecheck` 立刻红。
 *
 * ## 硬约束（同 `contract/index.ts` 文件头）
 * 本文件**只允许类型**：`import type`、`export interface/type`，不许有任何运行时实现
 * （浏览器里 `apps/web` 会把它整体擦除；混进实现就会把 `node:*` 依赖带进构建产物）。
 * 依赖闭包：`./types`（`SourceHealth`）、`./engine`（`ValidationIssue`）—— 两个都是纯类型模块。
 */

import type { ValidationIssue } from './engine';
import type {
  EngineAction,
  SourceHealth,
  UnifiedContent,
  UnifiedDetail,
  UnifiedListResult,
  UnifiedPlay,
} from './types';
// `#1053` 备份/WebDAV 恢复的逐实体计数 = 快照导入的同一份 `ImportResult`
import type { ImportResult, ReplaceRule } from './user-data';
// `#1054` 源分享 / 直链上传：规则形状与 `contract/index.ts` 的「两处放行」同一来源
import type { DirectLinkUploadRule } from '../direct-link-upload';

// ---------------------------------------------------------------------------
// `/api/engines`、`/api/sources` —— 源列表（源管理的唯一数据源）
// ---------------------------------------------------------------------------

/** `GET /api/engines` 的一项（`hub.registry.list()`） */
export interface EngineInfo {
  kind: string;
  version: string;
  capabilities: string[];
}

/** `/api/sources` 每项的开关状态（`Required<SourceState>`，见 `./types` 的 `SourceState`） */
export interface SrcState {
  enabled: boolean;
  searchEnabled: boolean;
  exploreEnabled: boolean;
  /**
   * `#428`（`D12`=A）**该源忽略 TLS 校验**（站点证书过期/自签名时才用）。
   * ⚠️ 缺省 `false`（与上面三条相反 —— 它是安全开关），开启后该源的请求不再校验服务端身份。
   */
  allowInsecureTls: boolean;
}

export interface SourceInfo {
  id: string;
  kind: string;
  /** `#335` 源的源地址（id 是有损规范化形态，反解不出原地址 ⇒ 需要它来「直接打开网页」） */
  url?: string;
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
  /** `#335` **网页型订阅源**（`singleUrl === true`）：点开即网页，发现页应直接开阅读页 */
  webViewOnly?: boolean;
  /**
   * `#1008` **订阅源有没有正文规则**（服务端 `ruleContent` / `ruleDescription` 非空）。
   * 缺省/`true` 时点文章走引擎（执行正文规则）；`false` 才按「加载原网页」处理。
   */
  hasContentRule?: boolean;
  /**
   * `#404` **订阅源有「启动页」**（`startHtml` 非空，静态近似）：发现页据此决定是否去调
   * `action=start` 取启动页 HTML。真值以 `start` 返回的 `html` 是否非空为准。
   */
  hasStartPage?: boolean;
  /**
   * `#583` **源的自绘 UI 开关**（Legado `customButton` / `eventListener`）。
   * 详情页据此决定是否渲染「源按钮」——按钮点击走 `POST /api/source-ui/eval`（event 由服务端取源脚本）。
   */
  customButton?: boolean;
  eventListener?: boolean;
  /**
   * `#307` **源图标 URL**（服务端 `publicSource` 取上游 `RssSource.sourceIcon`；
   * 书源没有图标字段 ⇒ 恒空）。前端「有就显示、加载失败或为空回落首字母头像」。
   */
  icon?: string;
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
  /**
   * `B6` **体检结果**（服务端 `publicSource` 下发）：五态 + 质量分 + `deadUntil`。
   * 未体检过的源无此字段 —— 排序/展示按 `effectiveSourceQuality` 的中性分处理。
   */
  health?: SourceHealth;
}

/** `GET /api/sources` 的响应体 */
export interface SourcesPayload {
  sources: SourceInfo[];
  /** 被界面删掉、磁盘上仍有文件的源 id（可「恢复已删除」一键还原） */
  removed: string[];
  /** `#645` 回收站清单：有名字/删除时间，两种源都在（用户源带 raw，文件源靠磁盘文件） */
  trash: TrashItem[];
}

/**
 * **R104（优化项 D-16）：源列表的轻量投影** —— `GET /api/sources/summary` 的每一条。
 *
 * 为什么要有它：源库上到 1000+ 之后，`GET /api/sources` 的实测体积是
 * **1,645,291 B（gzip 524,333）**，而其中 **`loginUrl` 一项就占 893,732 B（54%）**，
 * 另有 `comment` 167,771 B —— 这两项只有「源管理页 / 登录对话框」真正要用。
 * 而**首页**（外壳「N 源」徽标 + 统计卡）只需要种类与计数：它此前在 `mount` 时就拉整份全量，
 * 1000+ 源等于每次打开应用白传 1.6 MB。
 *
 * ## R124（F-18）：把「发现页 / 搜索候选池」也接上
 * R104 时这张投影只留 10 个字段，`health` / `sourceType` / `hasContentRule` / `hasStartPage` /
 * `url` / `icon` 刻意没带 —— 于是发现页与聚合搜索仍走全量。R124 补齐这 6 个字段后，
 * 那两处也换成投影（判据是「模板里用到的字段一个不少」，见 `docs/rounds/2026-12-31-202-r124.md`）。
 *
 * 仍然**不含**（每一条都有「为什么现在不需要」）：
 *  · `loginUrl`（893,732 B，54%）/ `comment`（167,771 B）—— 只有源管理页与登录对话框要用；
 *    `//error` 这个**布尔事实**改由 `err` 下发；
 *  · `loginKind` / `loginNeedBrowser` / `hasLoginInfo` —— 登录标记与「已登录」只在
 *    源管理页/发现页的登录对话框出现，那两处会按 id 查 `GET /api/sources/:id/login`；
 *  · `respondTime` / `lastUpdateTime` / `pinned` —— 只有源管理页的排序与置顶态要用。
 *
 * ⚠️ 它是 `SourceInfo` 的**结构子集**（必需字段 `id/kind/state/addedAt` 都在）⇒ 可以直接当
 * `SourceInfo[]` 用，前端无需区分两套模板。
 */
export type SourceSummary = Pick<
  SourceInfo,
  | 'id'
  | 'kind'
  | 'name'
  | 'state'
  | 'addedAt'
  | 'group'
  | 'customOrder'
  | 'hasSearch'
  | 'hasExplore'
  | 'webViewOnly'
  | 'hasContentRule'
  | 'hasStartPage'
  | 'url'
  | 'icon'
  | 'sourceType'
  | 'health'
> & {
  /**
   * 备注里带 `//error` 标记（首页「异常源」计数用）。
   * 只下发这一个**布尔事实**，不下发整段备注 —— `comment` 在 1059 源里是 167,771 B。
   */
  err?: true;
};

/** `GET /api/sources/summary` 的响应体（**加法**：`GET /api/sources` 的字节不受影响） */
export interface SourcesSummaryPayload {
  total: number;
  sources: SourceSummary[];
}

/** `#645` 回收站条目 */
export interface TrashItem {
  id: string;
  name?: string;
  kind?: string;
  /** 删除时间戳（0 = 旧墓碑迁移进来的，时间未知） */
  deletedAt: number;
  /** true = 文件源（文件仍在磁盘）；false = 用户源（恢复靠服务端存的 raw） */
  fileBacked: boolean;
  /** 用户源是否带了 raw（没带就恢复不了，界面要标出来） */
  hasRaw: boolean;
}

/** `POST /api/sources/validate-all` 的响应体（`hub.validateAll()`） */
export interface ValidateSummary {
  total: number;
  okCount: number;
  failedCount: number;
  results: Array<{ id: string; kind: string; name?: string; ok: boolean; issues: ValidationIssue[] }>;
}

/** `GET /api/sources/:id/categories`（`#653` CMS 分类，本地缓存）*/
export interface CmsCategoryItem {
  label: string;
  typeId: string;
}

// ---------------------------------------------------------------------------
// `/api/media-resolve`、`/api/shelf/resolve-url` —— 播放 / 书架侧的解析结果
// ---------------------------------------------------------------------------

/** `#394` 二级解析结果（服务端 `apps/server/src/media-resolve.ts` 的 JSON） */
export interface MediaResolveResult {
  ok: boolean;
  /** ok=true ⇒ 可播直链（可能就是原地址）；ok=false 恒空串 */
  url: string;
  /** 媒体格式（m3u8/mp4/...，由 core `inferPlayFormat` 口径给出；可能缺省） */
  format?: string;
  /** 直链的备选（页面里提多个候选时） */
  alternatives?: string[];
  /** 直链需要的头（如 Referer；页面里带出来什么给什么） */
  headers?: Record<string, string>;
  /** `direct`=本来就是直链 · `page`=从解析页提出 · `none`=失败 */
  kind: 'direct' | 'page' | 'none';
  /** ok=false 时的人读原因（前端直接展示） */
  reason?: string;
}

/**
 * `#625` URL → 书源识别的命中结果（服务端 `POST /api/shelf/resolve-url` 的每一项）。
 *
 * `by` 是上游三级链的哪一级命中的（`source-match.ts`）：`,{origin}` 显式指定 / 域名等值 /
 * `bookUrlPattern` 整串匹配。界面把它显示出来，用户就知道「为什么给我选这个源」。
 */
export interface UrlResolveMatch {
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  kind: string;
  by: 'url-option-origin' | 'base-url' | 'bookUrlPattern';
  /** 归一化后的 bookUrl（保留 `,{...}` 尾巴 —— 尾巴里可能是 POST/headers 选项） */
  bookUrl: string;
  steps: { step: string; tested: number; note: string }[];
}

export interface UrlResolveItem {
  url: string;
  match?: UrlResolveMatch;
}

// ---------------------------------------------------------------------------
// 聚合搜索 SSE / 运行态提示
// ---------------------------------------------------------------------------

export interface ScanSummary {
  scanned: string[];
  ok: string[];
  failed: Record<string, string>;
}

/** `/api/run` 响应里「需要人工过验证」的提示（服务端已自动开好会话） */
export interface NeedVerification {
  sessionId: string;
  url: string;
  phase: string;
}

/**
 * `/api/run` 响应里的**附加诊断字段**（引擎结果之外的宿主层信息）。
 *
 * 语义边界：它们只在**确实发生**时才出现（服务端「没有就不动响应形状」）——
 * 所以全部可选；前端据此弹 toast / 开验证浮层，而不是从 `items` 空不空去猜原因。
 */
export interface RunDiagnostics {
  /** 源脚本 `java.toast` / `java.longToast` 的原话（逐条弹） */
  toasts?: string[];
  /** `#482` 撞验证码/CF 且服务端已开好会话 ⇒ 前端在浮层里过完验证后自动重跑一次 */
  needVerification?: NeedVerification;
  /**
   * `#642` 本轮撞了挑战/拦截页且**没能过盾**（`count`/`via`/`urls`）。
   * 前端据此提示「站点要求验证」而不是让用户以为源坏了。
   */
  netChallenge?: { count?: number; via?: string; urls?: string[] };
  /** `#152` 本次请求期间有文本响应被体积护栏截断（`count` + 被截断的 `urls`） */
  netTruncated?: { count?: number; urls?: string[] };
}

// ---------------------------------------------------------------------------
// `POST /api/run` —— 单源单动作（请求 / 成功 / 失败）
// ---------------------------------------------------------------------------

/**
 * `/api/run` 的请求体。
 *
 * 为什么不直接写 `UnifiedRequest`：`UnifiedRequest` 还带 `loginAction` / `loginState` /
 * `loginForm`（登录链路，走 `/api/sources/:id/login*`），本条路由**不读**它们 ——
 * 若照抄过来，前端传了也不会生效却编译不报错。这里只列真正被消费的字段。
 */
export interface RunRequest {
  sourceId: string;
  action: EngineAction;
  keyword?: string;
  page?: number;
  filters?: Record<string, string>;
  id?: string;
  extra?: Record<string, unknown>;
  /** `#306` 跨页通道：上一页 `page.nextUrl` 原样回传（与页码无关的那类源） */
  nextUrl?: string;
}

/**
 * `/api/run` **成功**响应的形状 —— 引擎结果 ∪ 宿主诊断字段。
 *
 * 为什么是交叉而不是再写一遍字段：四个结果形态（列表 / 详情 / 正文 / 播放）**各自不同**，
 * 而诊断字段（toast / 验证会话 / 挑战页 / 截断）与形态**正交**（哪个动作都可能撞上）。
 * 写成一个新 interface 就得把四套字段都抄一遍，抄完立刻开始漂移。
 *
 * 谁在用这份声明（改它之前先看这三处，它们是同一条链）：
 *  · 生产：`packages/facade/src/hub.ts` 的 `run()` —— 结果对象上**挂** `toasts` /
 *    `netChallenge` / `netTruncated` 的地方（此前是 `as { toasts?: string[] }` 硬塞）；
 *  · 传输：`apps/server/src/index.ts` 的 `POST /api/run` —— 再补一个 `needVerification`；
 *  · 消费：`apps/web/src/api.ts` 的 `runAction()` —— 返回值就是它（此前是 `unknown`，
 *    调用方只能各自 `as` 猜形状）。
 */
export type RunResponse = (UnifiedListResult | UnifiedDetail | UnifiedContent | UnifiedPlay) & RunDiagnostics;

/**
 * `/api/run` **失败**响应的归因（`#1030`）。
 *
 * ⚠️ 这是 `classifyFail` 的输出类型**原样**（见 `core/diag/source-assert.ts`）——
 * 故意不 `import type` 过来：那个模块是**实现**模块（契约层只许引纯类型模块，见 `api.ts` 头注）。
 * 代价是这里多一份四值联合；好处是「谁给分类加了第五值」会在服务端赋值处直接编译报错。
 */
export type RunFailReason = 'net' | 'anti-bot' | 'engine' | 'rule';

/**
 * `/api/run` 失败响应体（HTTP 502，`failReason` 让前端/巡检区分
 * 「站点没让进门」与「源写错」）。
 */
export interface RunErrorPayload {
  /** 原始错误文本（可能形如 `NETWORK@request`，人话在 `detail.input`） */
  error: string;
  failReason?: RunFailReason;
  /** `#195` 源身份（重名源靠 `id` 定位） */
  source?: { id: string; name: string; url: string };
  /** `#954` 已自动禁用并标注「ARM 不支持」（命中 ARM 加固包） */
  quarantined?: boolean;
  /** `#482` 失败也可能只是「还没过 CF」⇒ 带上验证会话，让前端弹浮层而不是干报错 */
  needVerification?: NeedVerification;
  detail?: {
    input?: unknown;
    rule?: unknown;
    /** 内层异常（引擎包装前的原始错误） */
    cause?: unknown;
    stack?: string;
  };
}

// ---------------------------------------------------------------------------
// 源导入（`/api/sources/import*`）—— 预览 / 提交 / 进度
// ---------------------------------------------------------------------------

/**
 * ## 为什么不叫 `ImportPreview` / `ImportResult`
 * `./user-data` 已经导出了 `ImportResult`（`#201` **书签/阅读记录快照**导入的逐实体计数），
 * 而两个模块都在 `contract/index.ts` 里 `export *` ⇒ 同名会被 TS 判为重复导出。
 * 这里统一用 `SourceImport*` 前缀：**源规则**导入，与「用户数据快照导入」区分开。
 *
 * ## 三处共用（此前是 facade / 服务端 / 前端各写一份）
 *  · 生产：`packages/facade/src/importer.ts`（解析 + 分诊）+ `hub.previewImport()`；
 *  · 传输：`apps/server/src/index.ts` 的 `/api/sources/import-preview`、
 *    `POST /api/sources/import`、`GET /api/sources/import/:jobId`；
 *  · 消费：`apps/web/src/api.ts`（`ImportSourcesDialog` / `PassphraseImportDialog`）。
 */

/** 支持的导入格式（`legado` 书源 / `maccms` 苹果 CMS / `rss` 订阅 / `tvbox` 站点配置 / `live` 直播清单） */
export type SourceImportFormat = 'legado' | 'maccms' | 'rss' | 'tvbox' | 'live';
/** 用户可选格式：`auto` 交给服务端识别 */
export type SourceImportFormatHint = 'auto' | SourceImportFormat;

/**
 * 预览里的单条源（**不含 raw**，体积可控）。
 *
 * ⚠️ 勾选键必须用 `index`（在解析结果 `rows` 里的 0 基下标）**不是** `id`：
 * 同一份导入文本里可以有两条同 id 的源（合集文件常见），用 id 存勾选状态时两行会联动。
 */
export interface SourceImportPreviewItem {
  index: number;
  /** 入库 id（与 `deriveId` 同一规则，便于前端预览时判重） */
  id: string;
  kind: string;
  name: string;
  group?: string;
  /** `#941` 逐项类型标注（cms / jar / js / py / …） */
  runtime?: string;
}

/** `#914` TVBox 配置 `lives` 段里的一条直播源（随配置一并导入） */
export interface SourceImportLiveItem {
  name: string;
  url: string;
  /** 上游 `type`（0=txt 等，原样保留） */
  type: number | string;
  ua?: string;
  epg?: string;
  logo?: string;
  /** 来源仓库/配置名（直播源分组用） */
  group?: string;
}

/**
 * `#891` 一份 TVBox 配置里各类站点的数量。
 *
 * `ready` = 现在就能跑（只有 CMS 型）；`js/py/jar` 要等对应运行时；
 * `skipped` = ARM 加固（wexguard）且标准 jar 无等价类、导入时主动跳过的数量。
 * 结构必须与 `@yuedu/engine-tvbox` 的 `TriageCount`（`countTriage()` 的输出）一致 ——
 * core 不能依赖引擎包（依赖方向），所以这里落一份；facade 把 `TriageCount` 赋给它会编译校验。
 */
export interface SourceImportTriage {
  total: number;
  cms: number;
  js: number;
  py: number;
  jar: number;
  local: number;
  unknown: number;
  ready: number;
  skipped: number;
}

/** 直播清单格式（`#920`：整份 txt / m3u / json 只算**一个**直播源） */
export type SourceImportLiveFormat = 'm3u' | 'txt' | 'json';

export interface SourceImportLivePlaylist {
  format: SourceImportLiveFormat;
  /** 建议名称（文件名 / URL 主机名） */
  name?: string;
  /** 频道总数 / 分组数（服务端解析后补充） */
  total?: number;
  groups?: number;
}

/** 导入预览（**解析层**结果，UI 直接渲染） */
export interface SourceImportPreview {
  format: SourceImportFormat;
  /** 解析出的候选项总数 */
  parsedTotal: number;
  /** 可入库的**新源**（库里没有这个 id） */
  valid: SourceImportPreviewItem[];
  /** 库里同 id 但内容不同 ⇒ 导入会覆盖更新（默认勾选） */
  updatable: SourceImportPreviewItem[];
  /** 库里同 id 且内容等价 ⇒ 什么都不会变（默认不勾选） */
  duplicates: Array<SourceImportPreviewItem & { existingName?: string }>;
  errors: Array<{ index: number; reason: string }>;
  /** 原文前 140 字符 */
  preview: string;
  /** 解析出的条目总数（含重复/错误） */
  rowCount: number;
  /** `#941` 解析阶段主动跳过的条数（ARM 加固、PC 不支持） */
  skipped: number;
  /** 预览提示（如超大合集只采样编译了前 N 条） */
  note?: string;
  /** `#891` TVBox 分诊计数（仅 `format='tvbox'`） */
  triage?: SourceImportTriage;
  /** `#914` 随配置一并导入的直播源 */
  lives?: SourceImportLiveItem[];
  /** `#920` 整份内容被判定为单个直播清单 */
  live?: SourceImportLivePlaylist;
}

/**
 * `/api/sources/import-preview` 的响应 = 预览 + 原文字节数。
 *
 * 为什么 `bytes` 不在 `SourceImportPreview` 上：那是**解析器**的产出，解析器不读原文长度
 * （`hub.previewImport(input)` 只拿到文本、不负责统计），字节数是**路由**算的
 * （`Buffer.byteLength(got.text, 'utf-8')`，URL 抓取的文本才需要）。两处职责不同，别混成一个类型。
 */
export type SourceImportPreviewResponse = SourceImportPreview & { bytes: number };

/** 随配置导入的直播源统计（`liveStore.applyImported()` 的计数） */
export interface SourceImportLivesCount {
  added: number;
  updated: number;
  /** `skipExisting` 口径下「同地址已存在、按忽略处理」的条数 */
  skipped?: number;
  total: number;
}

/** 导入提交结果（新增 / 覆盖 / 跳过 / 失败 + 逐条明细） */
export interface SourceImportResult {
  format: SourceImportFormat;
  parsedTotal: number;
  parseErrors: Array<{ index: number; reason: string }>;
  inserted: number;
  updated: number;
  skipped: number;
  failed: number;
  results: Array<{
    id: string;
    ok: boolean;
    name?: string;
    error?: string;
    action?: 'inserted' | 'updated' | 'skipped';
  }>;
  /** `#914` 随配置导入的直播源统计（没有 `lives` 段时不出现） */
  lives?: SourceImportLivesCount;
  /** `#920` 整份直播清单落成单一源 */
  live?: { id: string; name: string; added: boolean; total: number; groups: number };
}

/** `D5` 异步导入的失败行（带原始行下标 ⇒ 前端「重试失败行」按它二次提交） */
export interface SourceImportJobFailedRow {
  index: number;
  id?: string;
  name?: string;
  error: string;
}

/** `D5` `async: true` 时 `POST /api/sources/import` 的即时回执 */
export interface SourceImportStartAck {
  jobId: string;
  total: number;
}

/** `D5` `GET /api/sources/import/:jobId` 的响应（完成时附最终 `result`） */
export interface SourceImportJobProgress {
  id: string;
  state: 'running' | 'done' | 'error';
  stage: 'import' | 'persist' | 'done';
  done: number;
  total: number;
  failed: SourceImportJobFailedRow[];
  elapsedMs?: number;
  result?: SourceImportResult;
  error?: string;
}

// ---------------------------------------------------------------------------
// `#914`/`#1051` 直播 / IPTV —— `/api/live/*` 那 8 条路由的形状
//
// 这一簇原来只有前端有类型（`apps/web/src/api.ts`），服务端返回的是裸对象字面量 ⇒
// 字段改名编译器不报错。现在两侧同一份。
// ---------------------------------------------------------------------------

/** `#923` 回看信息（清单里的 `catchup` / `catchup-source`） */
export interface LiveCatchupInfo {
  /** 回看协议：append / default / shift …（缺省 append） */
  type?: string;
  /** `catchup-source` 模板（可含 `{utc}` / `{start}` 等占位符） */
  source?: string;
  /** 可回看天数 */
  days?: number;
  /** 秒级修正 */
  correction?: number;
}

/** `#914` 一条直播源（TVBox `lives` 导入 / 本地 txt·m3u / 在线链接） */
export interface LiveSourceItem {
  id: string;
  name: string;
  url: string;
  type: number | string;
  group?: string;
  ua?: string;
  epg?: string;
  logo?: string;
  addedAt: number;
  updatedAt: number;
  /** `#920` local = 用户导入的本地 txt/m3u；缺省/remote = 在线链接 */
  kind?: 'local' | 'remote';
  /** `#940` 在线源已存本地副本：优先加载本地清单，不再每次回源 */
  localCopy?: boolean;
  /** 清单快照文件名（服务端 `live-playlists/`） */
  file?: string;
  format?: SourceImportLiveFormat;
  /** 导入时的原始文件名 */
  sourceName?: string;
  fetchedAt?: number;
}

export interface LiveChannelItem {
  name: string;
  /** 主线路（= `urls[0]`） */
  url: string;
  /** 同一频道的多条线路：播放默认第一条，失败按顺序切换 */
  urls?: string[];
  logo?: string;
  /** m3u 的 `tvg-id`：EPG 匹配首选键 */
  tvgId?: string;
  /** m3u 的 `tvg-name` / JSON 的 `tvgName`：EPG 名称匹配辅助键 */
  tvgName?: string;
  /** `#932` 频道级 `http-user-agent`：回看/防盗链按频道校验 UA 时透传给播放代理 */
  ua?: string;
  /** `#923` 回看信息；清单没写时为 undefined（页面据此隐藏回看入口） */
  catchup?: LiveCatchupInfo;
}

export interface LiveGroupItem {
  name: string;
  channels: LiveChannelItem[];
}

/** `GET /api/live/playlist/:id` 的响应 */
export interface LivePlaylistResult {
  source: LiveSourceItem;
  format: SourceImportLiveFormat;
  groups: LiveGroupItem[];
  total: number;
  /** `#931` 因 rtsp/rtmp 等协议不支持而被跳过的条目数 */
  skipped?: number;
  /** `#914` m3u 头部自带的 EPG（`x-tvg-url` / `url-tvg`），txt 清单没有 */
  epg?: string;
  fetchedAt: number;
  cached?: boolean;
  elapsedMs?: number;
  /** `#920` 来自服务端保存的本地清单 */
  local?: boolean;
  /** 在线抓取失败、回退到上次快照 */
  stale?: boolean;
  warning?: string;
}

/** `POST /api/live/sources`＝导入一条直播源的回执 */
export interface LiveSourceImportResult {
  source: LiveSourceItem;
  added: boolean;
  /** `#931` skipped = 因 rtsp/rtmp 等协议不支持而被跳过的条目数 */
  playlist: { format: SourceImportLiveFormat; total: number; groups: number; skipped?: number };
}

/** 直播源的「单条回执」族（编辑 / 存本地 / 删本地 / 复制）统一长这样 */
export interface LiveSourceWrap {
  source: LiveSourceItem;
}

/** 删除类路由的统一回执 */
export interface OkResult {
  ok: boolean;
}

/** `#914` EPG 节目：时间均为 epoch ms */
export interface LiveEpgProgram {
  title: string;
  start: number;
  stop: number;
  desc?: string;
  category?: string;
}

export interface LiveEpgSlot {
  now?: LiveEpgProgram;
  next?: LiveEpgProgram;
  /** `#914` 当天完整节目（按时间升序）；仅请求带 `schedule` 时返回 */
  programs?: LiveEpgProgram[];
}

/** `POST /api/live/epg/:id` 的响应 */
export interface LiveEpgResult {
  available: boolean;
  reason?: string;
  /** 与请求里的 `channels` 同下标；匹配不到为 null */
  items?: Array<LiveEpgSlot | null>;
  fetchedAt?: number;
  cached?: boolean;
  /** `#921` 节目单来源：直播源/清单地址 configured；全局启用的自定义源 custom；无可用源 none */
  mode?: 'configured' | 'custom' | 'none';
  /** 实际匹配到节目的频道数 */
  matched?: number;
  /** 直播源自带地址失败、回退到全局自定义源时的原失败原因（排障用） */
  fallbackFrom?: string;
}

/** `#921` 自定义 EPG 源地址簿里的一条 */
export interface EpgSourceItem {
  id: string;
  name: string;
  /** XMLTV 地址（`.xml` 或 `.gz`） */
  url: string;
  /** 是否参与查询；可同时启用多条 */
  enabled: boolean;
  addedAt: number;
  updatedAt: number;
}

/** `GET /api/live/epg-sources`；增删改也回这一份（外加可选的 `source`） */
export interface EpgSourcesResult {
  items: EpgSourceItem[];
  /** 已启用的 id，按优先级从高到低 */
  enabledIds: string[];
  /** 兼容字段：优先级最高的启用项 id；空串 = 没有启用任何源 */
  activeId: string;
  active: EpgSourceItem | null;
}

/** EPG 源增删改的回执：整份列表 + 本次操作的那一条 */
export interface EpgSourceWrap extends EpgSourcesResult {
  source: EpgSourceItem;
}

// ---------------------------------------------------------------------------
// `#1052` TVBox 网盘：Cookie 与扫码登录（`/api/tvbox/cookies`、`/api/tvbox/pan-login/*`）
//
// 这一簇以前**服务端与前端各写一份同名类型**（`tvbox-cookies.ts` / `tvbox-pan-login.ts`
// 与 `apps/web/src/api.ts`），且已经漂了：服务端的 `PanLoginState` 有 `savedAt`，前端没有。
// ---------------------------------------------------------------------------

/** 网盘平台标识（与 `tvbox-pan-login.ts` 的 `PLATFORMS` 对齐；`#955` 增加 115 / 阿里云盘） */
export type PanPlatform = 'quark' | 'uc' | 'baidu' | '115' | 'aliyun';

/** 按平台存的 cookie（值 = 拼好的 `Cookie:` 头；缺省/空串 = 该平台未登录） */
export type PanCookies = Partial<Record<PanPlatform, string>>;

/** `GET|PUT /api/tvbox/cookies`：用户自己粘贴；空串 = 未配置 */
export interface TvboxCookies {
  /** 全局 cookie（所有站点共用；多数人只需要配这一条） */
  global: string;
  /** 按站点 key 覆盖（键=站点 key 或名称，值=cookie） */
  bySite: Record<string, string>;
  /** `#896` 扫码登录写入的按平台 cookie，不显示明文 */
  byPan?: PanCookies;
}

/** `POST /api/tvbox/pan-login/start`：打开（或复用）登录窗 */
export interface PanLoginStartResult {
  ok: boolean;
  platform: PanPlatform;
  label: string;
  /** 实际打开的地址（手机扫码用） */
  url?: string;
  /** 窗口已经在跑、这次只是拉到前台 */
  reused?: boolean;
  error?: string;
}

/** `GET /api/tvbox/pan-login/status`：当前登录窗状态 */
export interface PanLoginState {
  platform: PanPlatform;
  label: string;
  loginUrl: string;
  /** 浏览器窗口是否还开着 */
  open: boolean;
  /** 该平台是否已经保存过 cookie */
  saved: boolean;
  savedAt?: number;
  /** cookie 长度（不返回明文，避免日志/截图泄漏） */
  cookieLen: number;
}

/** `POST /api/tvbox/pan-login/harvest`：读 cookie 存盘的结果 */
export interface PanHarvestResult {
  /** `#944` 服务端校验是否通过（cookie 齐 ≠ 登录有效） */
  verified?: boolean;
  /** `#944` 校验结论原文（成功也写，UI 直接显示） */
  verifyReason?: string;
  ok: boolean;
  platform: PanPlatform;
  label: string;
  /** 是否已经登录（关键 cookie 齐了） */
  loggedIn: boolean;
  /** 抓到的 cookie 条数 */
  count: number;
  /** 拼好的 Cookie 头长度 */
  cookieLen?: number;
  /** 是否已写进 tvbox-cookies.json */
  saved?: boolean;
  /** 缺哪个关键 cookie（给人话） */
  missing?: string[];
  error?: string;
}

/** `#912` 网盘转存临时文件清理结果 */
export interface PanCleanupResult {
  platform: PanPlatform;
  ok: boolean;
  /** `/TV` 里的视频文件数 */
  scanned: number;
  /** 实际删除的文件名 */
  deleted: string[];
  /** 因时间窗/保留最新而跳过的文件数 */
  skipped: number;
  /** 没有 cookie ⇒ 跳过 */
  noCookie?: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// `#1053` 备份 / WebDAV 簇（`/api/webdav*`、`/api/backup/*`）
//
// 这一簇以前**服务端与前端各写一份**，而且已经漂了：
//  · 服务端 `webdav-backup.ts` 的 `BackupResult` 有 `liveSources`（`#914` 带走的直播源条数），
//    前端 `WebDavBackupResult` 没有 —— 同一个响应，两边的字段集不同；
//  · 同一个形状两个名字：`SyncReport` ↔ `WebDavSyncReport`、`BackupItem` ↔ `WebDavBackupItem`；
//  · 服务端 `WebDavState.config` 是 `ReturnType<typeof publicWebDavConfig>`，前端是手写 interface。
//
// 统一后：服务端四个模块（`webdav-sync` / `webdav-backup` / `backup-build` / `legado-backup`）
// 用 `import type` + **原名 re-export**（调用点零改动），路由在**成功返回处**加 `satisfies`；
// 前端 `apps/web/src/api.ts` 也改成 `import type` + `export type`（views 不必改 import 路径）。
// ---------------------------------------------------------------------------

/** 对外配置（服务端 `publicWebDavConfig` 的返回：**密码恒为空串**，只有 `hasPassword`） */
export interface WebDavPublicConfig {
  url: string;
  username: string;
  /** 恒为空串 —— 回显不了；想改密码必须真的填一个新值 */
  password: string;
  /** 子目录；空 = 落在根 */
  dir: string;
  authEncoding: 'utf-8' | 'iso-8859-1';
  hasPassword: boolean;
}

/** `GET|PUT|DELETE /api/webdav` 的响应体 */
export interface WebDavState {
  /** 账号密码齐全才算「已配置」 */
  configured: boolean;
  config: WebDavPublicConfig;
  syncProgress: boolean;
  /** `B7` ④ 云端备份保留份数（1~10，默认 1） */
  backupKeep: number;
}

/**
 * `POST /api/webdav/test` 的结果。
 * ★ 失败**也回 200**（`{ok:false,kind,detail}`）—— 「密码不对」与「连不上 / 地址不是 WebDAV」要分得开；
 * `unconfigured` 是服务端对 4xx（配置本身不成立）的归一，不冤枉 DNS/端口/证书。
 */
export type WebDavCheckOutcome =
  | { ok: true }
  | { ok: false; kind: 'unauthorized' | 'unreachable' | 'not-webdav' | 'unconfigured'; detail: string };

/** `POST /api/webdav/sync`：一次阅读进度同步的报告（界面直接显示这些数字） */
export interface WebDavSyncReport {
  /** 本地书架书数 */
  books: number;
  /** 远端进度文件数 */
  remoteFiles: number;
  /** 实际下载的进度文件数（过了 `syncTime` 哨兵的） */
  downloaded: number;
  /** 采用了远端（本地被往前推）的书的 url */
  adopted: string[];
  /** 上传到远端的书的 url */
  uploaded: string[];
  /** 因为「远端不比本地新」而跳过的书数 */
  skipped: number;
  /** 逐条错误（**不中断**整个同步） */
  errors: Array<{ bookUrl: string; name: string; error: string }>;
}

/** `GET /api/webdav/backups` 的一项（远端备份文件） */
export interface WebDavBackupItem {
  name: string;
  size: number;
  lastModify: number;
}

/** `GET /api/webdav/backups` 的响应体（列表**最新的在前**，界面照此顺序显示） */
export interface WebDavBackupsPayload {
  backups: WebDavBackupItem[];
}

/** `POST /api/webdav/backup`：备份当前整库到云端的报告 */
export interface WebDavBackupResult {
  fileName: string;
  /** zip 字节数 */
  bytes: number;
  /** 快照里的书数（便于界面核对「备份了多少」） */
  books: number;
  /** `#621`：这份备份实际带了哪些内容 */
  included: string[];
  /** `#621`：zip 里的条目（`encrypted=true` 的是 AES 密文） */
  entries: Array<{ name: string; bytes: number; encrypted: boolean }>;
  /** `#621`：勾了但本机没数据的敏感项（要显示给用户，别让他以为登录态存进去了） */
  skippedSensitive: Array<{ id: string; why: string }>;
  /** `#914`：带走的直播源条数 */
  liveSources: number;
  /** `B7` ④ 轮转结果：保留/删除了哪些备份 */
  rotation?: { keep: number; kept: string[]; deleted: string[] };
  /** `B7` ④ 轮转失败（备份本身已成功） */
  rotationError?: string;
}

/**
 * `#621` 本仓支持的备份勾选项。
 *
 * 与上游 12 项不是一对一：上游的「封面 / 背景图」在本仓没有对应物 ⇒ 不给出假选项
 * （勾了却什么都不做的选项比没有更坏），缺口在 `BackupOptionsPayload.unsupported` 里列明。
 */
export type BackupOptionId =
  | 'bookshelf'
  | 'annotations'
  | 'rules'
  | 'history'
  | 'settings'
  | 'chapters'
  | 'liveSources'
  | 'cookies'
  | 'sourceVariables';

/** `#621` 一个可勾选的备份内容 */
export interface BackupOptionMeta {
  id: BackupOptionId;
  label: string;
  desc: string;
  /** 默认勾选 */
  defaultOn: boolean;
  /** 敏感项：必须给口令，且进 zip 时是 AES 密文 */
  sensitive?: boolean;
}

/** `GET /api/backup/options` 的响应体（界面不硬编码这份清单，否则就是第二份真相源） */
export interface BackupOptionsPayload {
  options: BackupOptionMeta[];
  defaultOn: string[];
  /** 上游有、本仓没有对应物的项（界面可以拿它解释「为什么没有勾选框」） */
  unsupported: Array<{ upstreamKey: string; label: string; why: string }>;
}

/** 两种备份模式（Legado 兼容 / 本仓完整）的一项 */
export interface BackupModeOption {
  id: string;
  label: string;
  desc: string;
  defaultOn: boolean;
  /** 依赖项：勾了本项必须同时勾这些（成组） */
  requires?: string[];
  /** 敏感项（Cookie / 源变量）：必须给口令 */
  sensitive?: boolean;
}

/** `GET /api/backup/modes` 的响应体 */
export interface BackupModesPayload {
  legado: { options: BackupModeOption[]; defaultOn: string[] };
  full: { options: BackupModeOption[]; defaultOn: string[] };
}

/** 备份格式：`legado` = 与手机端字段兼容的导出 · `full` = 本仓完整导出 */
export type BackupFormat = 'legado' | 'full';

/**
 * `POST /api/backup/inspect` 的预检结果（不写库）。
 *
 * Legado 与完整备份的字段并集：两个分支各有自己的分段（`books` / `annotations` / `stats` …），
 * 界面按 `format` 取用。分段内部留给服务端（它们是预检的内部形状，不构成稳定契约）——
 * 这里只锁住**跨分支共有**且界面真要读的字段，其余用索引签名兜住。
 */
export interface BackupInspectResult {
  token: string;
  format: BackupFormat;
  mode: BackupFormat;
  /** 本次将会生效的勾选项（客户端一律拿字符串 id，可直接回传给 apply） */
  options?: string[];
  /** `options` 的元信息（Legado 的带 `count`：包里这一类有多少条） */
  optionMeta?: Array<BackupModeOption & { count?: number }>;
  /** 完整备份：包内实际可恢复的项 */
  available?: string[];
  entries?: Array<{ name: string; bytes: number; recognized?: boolean }>;
  unknownEntries?: string[];
  parseErrors?: Array<{ entry: string; error: string }>;
  skipped?: Array<{ entry: string; why: string; count: number }>;
  warnings?: string[];
  books?: Record<string, unknown>;
  annotations?: Record<string, number>;
  rules?: Record<string, number>;
  history?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  stats?: Record<string, number>;
  included?: string[];
  legacy?: boolean;
  [k: string]: unknown;
}

/**
 * `POST /api/backup/export` 的**客户端形态**：
 * 服务端回的是 zip 字节 + `content-disposition` / `x-backup-stats` 头，
 * `apps/web/src/api.ts` 把它们组装成这个对象给调用方（服务端不产出它，但它是这条通道的消费形态）。
 */
export interface BackupExportResult {
  blob: Blob;
  fileName: string;
  stats: Record<string, unknown>;
  warnings: string[];
}

/** `POST /api/webdav/restore`（**破坏性**：走非累加管线，会覆盖现有数据） */
export interface WebDavRestoreResult {
  fileName: string;
  /** 快照导入的逐实体计数（books/chapters/… 各含 added/updated/kept/skipped） */
  counts: ImportResult;
  /** `#621`：这份备份声明带了哪些内容（未声明的字段本次**未改动**） */
  included: string[];
  /** `#621`：旧格式备份（没有 `included`） */
  legacy: boolean;
  cookiesRestored: number;
  sourceVariablesRestored: number;
  /** `#914`：写回的直播源条数 */
  liveSourcesRestored: number;
  /** `#621`：恢复过程中的非致命提示 */
  warnings: string[];
}

// ---------------------------------------------------------------------------
// `#1054` 源分享 / 直链上传 / 系统代理簇
// （`/api/share/direct-link*`、`/api/sources/:id/share-passphrase`、`/api/network-proxy*`）
//
// 这一簇以前三处各自声明同一个形状：
//  · `packages/facade/src/direct-link-upload.ts` 的 `DirectLinkUploadResult`（执行层产出）；
//  · `apps/server/src/share-direct-link.ts` 的 `DirectLinkUploadState` / `ShareSourceResult`；
//  · `apps/web/src/api.ts` 的 `DirectLinkState` / `DirectLinkTestOutcome` / `SharePassphrase*`。
// 名字不同、`defaults` 一侧 readonly 一侧可变 ⇒ 同一份响应，三边各说各话。
// 现在唯一声明在这里：facade 与服务端模块用 `import type` + 原名 re-export，前端只 re-export。
// ---------------------------------------------------------------------------

/** 一次直链上传的实况（排障时 `responseBody` 是唯一线索：网盘拒绝的原因就在里面） */
export interface DirectLinkUploadResult {
  /** 最终下载地址（`downloadUrlRule` 求值结果） */
  downloadUrl: string;
  /** 真正 POST 到的地址（URL 已剥离 `,{…}` 选项尾巴） */
  requestUrl: string;
  /** 上传响应体原文 */
  responseBody: string;
  /** 实际发出去的文件名（compress 时是 `xxx.zip`） */
  fileName: string;
  /** 实际发出去的 content type */
  contentType: string;
  /** 实际上传的字节数 */
  byteLength: number;
  /** 是否发生了 zip 压缩 */
  compressed: boolean;
}

/** `GET|PUT|DELETE /api/share/direct-link`：配置的对外形态 */
export interface DirectLinkState {
  /** 当前生效的规则（自定义优先，否则内置第 1 条） */
  rule: DirectLinkUploadRule;
  /** false = 正在用内置默认 */
  custom: boolean;
  /** 内置 3 条（界面「导入默认」用） */
  defaults: DirectLinkUploadRule[];
}

/**
 * `POST /api/share/direct-link/test`：用 `test.json` + `{}` 真发一次。
 * ★ 失败**也回 200**（`{ok:false,error}`）—— 语义是「报告结果」而不是「提交失败」。
 */
export type DirectLinkTestOutcome =
  | { ok: true; result: DirectLinkUploadResult }
  | { ok: false; error: string };

/** `POST /api/sources/:id/share-passphrase` 成功体（源 json → 直链上传 → 口令） */
export interface SharePassphraseResult {
  /** 网盘返回的下载地址 */
  downloadUrl: string;
  /** 可直接复制给别人的口令 */
  passphrase: string;
  /** 口令里的过期毫秒时间戳；0 = 永久 */
  expiresAt: number;
  /** 本次上传的实况（文件名 / 大小 / 是否压缩 / 真正打到的地址） */
  upload: DirectLinkUploadResult;
  /** 生效规则摘要（界面提示「用了哪个网盘」） */
  summary: string;
}

/**
 * `POST /api/sources/:id/share-passphrase` 失败体（4xx/5xx）。
 *
 * `kind` 让界面按类给文案，别塌成一句「分享失败」：
 * `empty` 源内容为空（400）· `unshareable` 网盘地址编不成口令（409，**仍带 `downloadUrl`**，
 * 白上传了也要把链接交给用户）· `upload` 上传本身失败（502，`detail` 里是网盘原话）。
 */
export interface SharePassphraseErrorPayload {
  /** 大写错误码（`EMPTY` / `UNSHAREABLE` / `UPLOAD`） */
  error: string;
  kind?: 'empty' | 'unshareable' | 'upload';
  detail?: string;
  downloadUrl?: string;
}

/**
 * 分享结果的**客户端形态**：把 HTTP 状态码归一成 `kind`，调用方不必读 `status`。
 * （`notfound` 来自 404、`network` 来自 fetch 抛错 —— 两者服务端都没有 JSON 体。）
 */
export type SharePassphraseOutcome =
  | { ok: true; value: SharePassphraseResult }
  | { ok: false; kind: 'notfound' | 'empty' | 'unshareable' | 'upload' | 'network'; message: string; downloadUrl?: string };

/** `GET|PUT /api/network-proxy`（`#386` 引擎系统代理） */
export interface NetworkProxyState {
  enabled: boolean;
  url: string;
}

// ---------------------------------------------------------------------------
// `#1055` 源订阅 / TVBox 订阅簇（`/api/source-subscriptions`、`/api/tvbox/subscriptions*`）
//
// 病史：地址簿的形状在 `source-subscriptions.ts` / `tvbox-subscriptions.ts` / `tvbox-active.ts`
// 与前端各写一份；而 `#937` 的导入结果、`#937`/`#919` 的启用预览与启用结果**只有前端有类型**
// （服务端是裸对象字面量）⇒ 服务端改名前端不会红。现在统一在这里声明，路由按它标注。
// ---------------------------------------------------------------------------

/**
 * B21 源订阅的格式。
 *
 * ⚠️ 与 `SourceImportFormat` **不同**：这里是「地址簿里这一条**指定的**格式」，
 * 所以多一个 `auto`，且**不含 `live`**（直播源走自己的清单，不进源订阅地址簿）。
 * 取值集合必须与 `source-subscriptions.ts` 的 `FORMATS` 逐字一致。
 */
export type SourceSubFormat = 'auto' | 'legado' | 'maccms' | 'rss' | 'tvbox';

/** `#891` B3：订阅指向的是单份配置、多仓清单，还是本地包 */
export type SourceSubScope = 'single' | 'multi' | 'local';
export type SourceSubDialect = 'legado' | 'tvbox';

/** `#891` B3：最近一次同步的分诊计数（UI 上「这批源现在能跑几条」） */
export interface SourceSubTriage {
  total: number;
  cms: number;
  js: number;
  py: number;
  jar: number;
  local: number;
  unknown: number;
  ready: number;
}

/** `GET|PUT /api/source-subscriptions` 的一项（`B21` 远程源列表地址簿） */
export interface SourceSubscription {
  id: string;
  name: string;
  url: string;
  format: SourceSubFormat;
  /** 创建时间（毫秒） */
  createdAt: number;
  /** 最近一次确认预览/导入的时间（毫秒）；0 = 从未 */
  updatedAt: number;
  /* ↓ `#891` B3：全部可选 ⇒ 老地址簿零迁移 */
  dialect?: SourceSubDialect;
  scope?: SourceSubScope;
  /** 多仓展开出的子配置指回父仓库 */
  parentId?: string;
  /** 本地包根目录（`clan://` 解析用；http 订阅为空） */
  root?: string;
  triage?: SourceSubTriage;
}

/** `GET|PUT /api/source-subscriptions` 的响应体 */
export interface SourceSubscriptionsPayload {
  items: SourceSubscription[];
}

/** `#918` TVBox 订阅链接的一项（源管理 →「导入源」→ TVBox 站点源） */
export interface TvboxSubscription {
  id: string;
  name: string;
  url: string;
  /** 旧版多仓展开留下的父清单地址（仅供兼容读取，新数据不再写入） */
  parentUrl?: string;
  createdAt: number;
  updatedAt: number;
}

/** `POST /api/tvbox/subscriptions/import`（`#937`）：列表只存单仓；多仓已按 storeHouse 拆好 */
export interface TvboxSubscriptionImportResult {
  items: TvboxSubscription[];
  added: number;
  /** 多仓里已在列表、被跳过的子仓数 */
  skipped: number;
  kind: 'single' | 'multi';
  warnings: string[];
}

/** `#937` 启用前预览：逐线路、逐站点的「新增 / 重复 / 更新」 */
export type TvboxActivateVerdict = 'new' | 'dup' | 'update';

export interface TvboxActivatePreviewEntry {
  line: string;
  name: string;
  kind: string;
  verdict: TvboxActivateVerdict;
}

export interface TvboxActivatePreviewLine {
  name: string;
  url: string;
  new: number;
  dup: number;
  update: number;
  errors: number;
  error?: string;
}

/** `POST /api/tvbox/subscriptions/:id/activate-preview` 的响应体（**不写库**） */
export interface TvboxActivatePreview {
  ok: true;
  subscriptionId: string;
  name: string;
  url: string;
  lines: TvboxActivatePreviewLine[];
  entries: TvboxActivatePreviewEntry[];
  summary: { new: number; dup: number; update: number; errors: number; lines: number };
  warnings: string[];
  errors: Array<{ name: string; error: string }>;
}

/** `#919` 当前启用仓库（服务端台账摘要，**不含逐源清单**） */
export interface TvboxActiveRepo {
  subscriptionId: string;
  name: string;
  url: string;
  importedAt: number;
  sourceCount: number;
}

/** `GET /api/tvbox/subscriptions` 的响应体（`active` = 当前启用仓，没有则 `null`） */
export interface TvboxSubscriptionsPayload {
  items: TvboxSubscription[];
  active: TvboxActiveRepo | null;
}

export interface TvboxActivationLine {
  name: string;
  url: string;
  inserted: number;
  updated: number;
  skipped: number;
  failed: number;
  preview: { new: number; update: number; dup: number; errors: number };
  error?: string;
}

/** `POST /api/tvbox/subscriptions/:id/activate` 的响应体（`#919` 启用一条订阅） */
export interface TvboxActivationResult {
  ok: boolean;
  subscriptionId: string;
  inserted: number;
  updated: number;
  skipped: number;
  failed: number;
  /** 本次清理的上一仓源数 */
  removed: number;
  /** 上一仓里有、但被用户改过而保留的源数 */
  kept: number;
  totalSources: number;
  lines: TvboxActivationLine[];
  errors: Array<{ name: string; error: string }>;
  active: TvboxActiveRepo | null;
  /** 切仓时顺带导入的直播源计数（`#914`；配置里没有 `lives` 段时字段不出现） */
  lives?: { added: number; updated: number; skipped?: number; total: number };
}

// ---------------------------------------------------------------------------
// `#1056` TVBox 本地包 / 蜘蛛资产簇（`/api/tvbox/package*`、`/api/tvbox/assets`）
//
// 病史：`#891` B2/B3 的结果形状只有前端有类型（服务端是裸对象字面量），
// 而服务端的 `TvboxAsset` 与前端 `TvboxAssetUploadResult.saved[]` 是同一个形状的两份声明。
// ---------------------------------------------------------------------------

/** 本地蜘蛛资产（`#891` B2）的类型：Python 侧车 / JS 规则 */
export type TvboxAssetKind = 'py' | 'js';

/** 一份已落盘的蜘蛛资产（内容哈希前 16 位即 id，换机器重新导入同内容命中同一 id） */
export interface TvboxAssetItem {
  /** 内容哈希前 16 位（= 目录名） */
  id: string;
  /** 文件名（已净化） */
  name: string;
  kind: TvboxAssetKind;
  bytes: number;
  createdAt: number;
}

/** `GET /api/tvbox/assets` 的响应体 */
export interface TvboxAssetsPayload {
  items: TvboxAssetItem[];
  root: string;
}

/** `#891` B3 本地包内的一份站点配置（`path` 用于改选线路时取回原文） */
export interface TvboxPackageConfigInfo {
  /** 包内相对路径，用于 `POST /api/tvbox/package/config` 取回原文 */
  path: string;
  name: string;
  sites: number;
  ready: number;
  bytes: number;
}

/**
 * 本地包（zip）的对外摘要。
 *
 * ⚠️ 服务端落盘记录还有 `dir` / `bases` / `createdAt`（`clan://` 解析与台账用），
 * 那些是**内部字段**，不构成对前端的契约 —— 这里只声明界面真要读的部分。
 */
export interface TvboxPackageInfo {
  id: string;
  name: string;
  configs: TvboxPackageConfigInfo[];
  /** 包里被跳过的条目（非配置 / 超限 / 路径越界） */
  skipped: string[];
}

/** `GET /api/tvbox/packages` 的响应体 */
export interface TvboxPackagesPayload {
  items: TvboxPackageInfo[];
}

/** `POST /api/tvbox/package`（`#891` B3）：装包并挑出主配置 */
export interface TvboxPackageInstallResult {
  pkg: TvboxPackageInfo;
  /** 服务端建议的主配置原文 —— 直接喂给既有导入预览 */
  main?: { path: string; text: string };
  hint: string;
}

/** `POST /api/tvbox/package/config`：改选包内另一份配置 */
export interface TvboxPackageConfigResult {
  text: string;
  /** 回显取的是哪一份（相对路径） */
  path: string;
}

/** `POST /api/tvbox/assets`（`#891` B2）：落盘并建源的结果 */
export interface TvboxAssetUploadResult {
  saved: TvboxAssetItem[];
  /** 已建成的源（`api` 是 `localpy://` / `localjs://` 形态，服务端派生的） */
  imported: Array<{ id: string; name?: string; api: string }>;
  failed: Array<{ name: string; error: string }>;
  root: string;
}

// ---------------------------------------------------------------------------
// `#1057` 健康检查 / 全链验证簇（`/api/sources/:id/verify*`、`/api/sources/health/*`）
//
// 病史：`VerifyStage` / `VerifyOutcome` / `VerifyLogLine` 在 `packages/facade/src/hub.ts`
// 与前端各写一份（`#693`/`#696`/`#1044` 每次改字段都要改两处）；
// `HealthJob` 在服务端 `index.ts` 是**内部结构**（带 `AbortController` / `startedAt`），
// 对外形状只由 `publicHealthJob` 拼出来 ⇒ 前端那份是「照抄了一遍投影结果」。
// ---------------------------------------------------------------------------

/** 全链验证的段名（执行顺序即下列顺序；`explore*` 是发现链路深校验，`#472`） */
export type VerifyStageKey =
  | 'domain'
  | 'search'
  | 'explore'
  | 'exploreInfo'
  | 'exploreToc'
  | 'exploreContent'
  | 'info'
  | 'toc'
  | 'content';

/**
 * 一段的验证结果（`#693` 带摘要与耗时，对齐 Legado 调试信息流）。
 */
export interface VerifyStage {
  ok: boolean;
  error?: string;
  /** 结果摘要（如 `12 条` / `35 章` / `正文 5231 字`） */
  detail?: string;
  /** 本段耗时毫秒 */
  ms?: number;
  /**
   * `#1044` 该段**不适用**（源里没有这条规则，服务端按能力分流跳过）：
   * 既不通过也不失败 —— 工坊时间轴显示「未配置」，体检评分不扣分。
   */
  skipped?: boolean;
}

/**
 * `#696` 调试信息流的一行（服务端 `event: log` 帧）。
 * `at` 是**服务端**时间戳（epoch ms）⇒ 前端减首行得到 `[mm:ss.mmm]`，不受网络批处理影响。
 */
export interface VerifyLogLine {
  at: number;
  msg: string;
  level?: 'info' | 'warn' | 'error';
}

/** 一次全链验证的结论（`event: done` 帧 / 一次性接口的响应体） */
export interface VerifyOutcome {
  ok: boolean;
  message: string;
  /** 响应耗时毫秒（Legado respondTime） */
  respondTime: number;
  stages: Partial<Record<VerifyStageKey, VerifyStage>>;
  /**
   * `#947` 单条「检验」= 单条体检：服务端顺带把结果落进健康表，
   * 这里回的是**落表之后**的健康态（列表的五态/质量分同一份口径）。
   */
  health?: SourceHealth;
}

/** 全链验证的选项（`POST .../verify` 与 `.../verify/stream` 的请求体） */
export interface VerifyOpts {
  keyword?: string;
  /** 失败时给源打标（落盘） */
  markOnError?: boolean;
  checkSearch?: boolean;
  checkDiscovery?: boolean;
  checkDiscoveryDeep?: boolean;
  /** `#694` `name` = 分类显示名（时间轴据此显示「分类「热血」」而不是一长串 URL） */
  explorePick?: { key: string; value: string; name?: string };
}

/** `POST /api/sources/health/check` 的请求体（`B6` 体检） */
export interface HealthCheckOpts {
  ids?: string[];
  limit?: number;
  concurrency?: number;
  keyword?: string;
  kind?: string;
  /** 默认 false：`dead` 且未过 3 天跳过期的源不体检 */
  includeDead?: boolean;
}

/** 体检任务里的一条结果 */
export interface HealthCheckItem {
  id: string;
  health: SourceHealth;
}

/** 体检任务（对外投影；内部还有 `AbortController` / `startedAt`，不下发） */
export interface HealthJob {
  id: string;
  state: 'queued' | 'running' | 'done' | 'cancelled' | 'error';
  total: number;
  done: number;
  elapsedMs: number;
  error?: string;
  /** 中止后仍保留已完成条目 */
  results: HealthCheckItem[];
}

/** `POST /api/sources/health/check` 的响应体 */
export interface HealthCheckStartResult {
  jobId: string;
  total: number;
  /** 本次实际入队的源 id（已经过 `dead` 跳过与质量分排序） */
  ids: string[];
}

// ---------------------------------------------------------------------------
// `#1058` 源导入 / 导入预览任务 / 净化规则导入预览簇
// （`/api/sources/import*`、`/api/sources/import-preview-job*`、`/api/user/replace-rules/import-preview`）
//
// 病史：这三个请求/响应形状只有前端有类型（服务端是内联 `Body: { … }` 与裸字面量），
// 而且 `PreviewJob` 是 `publicPreviewJob` **投影结果**的照抄 —— 服务端漏一个字段前端不知道。
// ---------------------------------------------------------------------------

/** 源导入的输入（粘贴文本 / 服务端代抓 URL，二选一，`text` 优先） */
export interface ImportInput {
  /** 粘贴文本 / 上传文件内容；与 `url` 二选一（`text` 优先） */
  text?: string;
  /** 由**服务端**抓取（绕开浏览器 CORS） */
  url?: string;
  format?: SourceImportFormatHint;
  defaultGroup?: string;
  /** `#920` 上传文件名（直播清单用它当源名称） */
  sourceName?: string;
}

/**
 * `#891` 导入预览任务（多仓展开实测近百秒 ⇒ 建 job 轮询，POST 立即回 id）。
 * 形态对齐既有导入任务：**不写任何持久状态**，进程重启即丢。
 */
export interface ImportPreviewJob {
  id: string;
  state: 'running' | 'done' | 'error';
  /** running 时细分阶段：`expand`（多仓展开）→ `parse`（解析 + 采样编译） */
  stage: 'expand' | 'parse' | 'done';
  /** 已抓取的子仓数 / 已知子仓数（界面显示 `n/m`） */
  fetched: number;
  declared: number;
  /** 当前展开深度（多仓可能嵌套） */
  depth: number;
  elapsedMs: number;
  /** 解析完成后的预览（与 `/api/sources/import-preview` 同一形状） */
  preview?: SourceImportPreviewResponse;
  error?: string;
}

/** `#266` 净化规则导入预览（服务端只做「取文本」+ 调 core 的解析纯函数） */
export interface ReplaceRuleImportPreview {
  parsedTotal: number;
  /** 解析出的规则本体（与用户数据里落库的同一形状；此前前端只能 `as unknown as` 硬转） */
  rules: ReplaceRule[];
  errors: Array<{ index: number; reason: string }>;
  /** 前若干条的可读预览（人工核对用） */
  preview: string;
  /** 原始文本字节数 */
  bytes: number;
}

// ---------------------------------------------------------------------------
// `#1059` 资源缓存统计簇（`/api/assets/stats`、`/api/assets/clean`）
//
// 病史：core 的 `AssetStats`（`packages/core/src/assets/store.ts`）只到 `maxBytes`，
// 而服务端这条路由又**追了** `jslibMirror` / `manifest` 两段 ⇒ 前端只能另写一份「响应版」。
// 这里声明的是**响应**形状（core 那份仍是存储层的形状，两者不是同一个东西）。
// ---------------------------------------------------------------------------

/** `GET /api/assets/stats` 的响应体（core 的统计 + 远程 js 镜像 + manifest 路径） */
export interface AssetStats {
  count: number;
  bytes: number;
  /** 超过 TTL 的条数 */
  stale: number;
  /** 读取失败/校验不过的条数 */
  broken: number;
  oldestFetchedAt: number | null;
  byKind: Record<string, { count: number; bytes: number }>;
  ttlDays: number;
  maxBytes: number;
  jslibMirror: { count: number; bytes: number };
  manifest: string;
}

/** `POST /api/assets/clean` 的清理结果 */
export interface AssetCleanResult {
  removed: number;
  bytes: number;
  /** `guard` / `payload` 永不自动删 ⇒ 被跳过的分组名 */
  skipped: string[];
}

/** `POST /api/assets/clean` 的响应体 */
export type AssetCleanResponse = { ok: true } & AssetCleanResult;
