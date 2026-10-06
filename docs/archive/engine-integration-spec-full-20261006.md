# Engine-Integration-Spec 引擎接入规范

> 摘要：新增引擎只实现 `RuleEngine` 契约 + 统一数据模型，**不动 UI、不改 facade**；
> 引擎之间禁止互相 import（eslint `no-restricted-imports`）。共享层改动必须同步 L1 与 worker 两处实现。

---

## 1. 必须实现的最小面（`RuleEngine`）

```ts
interface RuleEngine<TRule> {
  kind: string;                        // 'legado' | 'maccms' | 'rss' | 'haikuo' | ...
  version: string;
  capabilities: EngineAction[];        // ['home','category','search','detail','content']
  detect(raw): boolean;                // 能否处理这份源配置
  compile(raw): CompileResult<TRule>;  // **只做解析 + 校验，不做网络**
  validate(rule): ValidationIssue[];
  search(rule, req, ctx): Promise<UnifiedListResult>;
  home?(rule, req, ctx): Promise<UnifiedListResult>;
  category?(rule, req, ctx): Promise<UnifiedListResult>;
  detail?(rule, req, ctx): Promise<UnifiedDetail>;
  content?(rule, req, ctx): Promise<UnifiedContent>;
  play?(rule, req, ctx): Promise<UnifiedPlayResult>;   // maccms 已用
  decodeImage?(...): Promise<...>;                     // legado imageDecode 已用
}
```

要点：
- **引擎私有字段放各自 `TRule`**，facade 不感知；跨引擎只走 `Unified*` 模型。
- `compile` 必须**纯函数**（可缓存、可并发）；网络/状态只在 `search/home/...` 里做。
- UI 按 **`capabilities`** 决定入口显隐，**不要写 `if (kind === 'rss')`**。

## 2. 统一数据模型（facade → UI 只认这些）

| 模型 | 关键字段 | 说明 |
|---|---|---|
| `UnifiedItem` | `id / kind / title / cover / subtitle / summary / tags / layout / payload` | `kind: 'book'\|'video'\|'article'\|'audio'\|'image'\|'file'`；`layout` 决定 UI 组件 |
| `UnifiedListResult` | `items / page{page,pageCount,total,hasMore} / filters / hint` | `filters` 是**发现页/筛选**的统一载体；`hint` 解释「为什么空」（见 §6） |
| `UnifiedChapter` | `title / payload{chapterUrl} / order / isVolume / isVip / isPay / tag` | 目录统一模型 |
| `UnifiedContent` | `paragraphs / media / subContent / imageStyle / imageDecode` | 正文/媒体统一模型 |
| `UnifiedDetail` | `id / kind / title / cover / subtitle / summary / tags / meta / chapters / coverDecode` | 详情统一模型 |
| `EngineError` | `code / engine / sourceId / stage / retryable / trace` | 错误码集中定义，**禁止抛裸 Error 到 facade** |

## 3. 筛选 / 发现的统一语义（跨引擎复用）

```ts
interface FilterGroup { name: string; key: string; options: FilterOption[] }
interface FilterOption {
  name: string; value: string;
  header?: boolean;                                 // 分组标题（不可点）
  kind?: 'url'|'text'|'button'|'toggle'|'select';   // 交互类型
  layout?: { flexGrow?: number; flexBasisPercent?: number };
  chars?: string[]; default?: string; action?: string;
}
const EXPLORE_INPUT_KEY = '$input';                 // filters.$input = JSON 的交互输入态
```

- **提交方式**：选分类 → `filters[key] = value`；交互控件 → `filters.$input = '{"频道":"男生频道"}'`。
- **引擎侧持久化**：`ctx.storage` **按源**存（legado 用 `explore-input:<sourceId>`），下次求值注入脚本。
- **RSS 引擎**：分类 = 分组/标签，直接复用 `FilterGroup`；**海阔小程序**的「页面参数」与 `$input` 同构，勿另造字段。
- 发现页可用判据 = **源侧有「发现入口字段」**（legado = `exploreUrl` 非空）**且**未被源侧开关禁用（`enabledExplore`）。

## 4. 能力隔离与共享

- 共享能力放 `packages/core`：`selector`、`sandbox`（worker 池 + L1 求值）、`net`、`store`、`diag`。
- **改共享层要同步两处**：`selector/js.ts` 的 `makeJavaStub`（L1）与 `sandbox/worker-pool.ts` 的 worker 内 java 绑定
  —— 历史教训：worker 手抄副本漂移导致 11 个 API 缺失/签名不符。已有测试兜底。
- 需要 DOM/Proxy 等**不可结构化克隆**的绑定 ⇒ 走 `env.jsEvalSync`（进程内同步），不要丢进 worker 池。

## 5. WebView 依赖字段的分层替代

| 层 | 覆盖 | 依赖 |
|---|---|---|
| **L1 静态抓取** | 无 JS 依赖的页面 | 无 |
| **L2 无头 Chromium `--dump-dom`** | `java.webView` / `startBrowserAwait` / `webViewGetSource` 的「取渲染后 DOM」；`sourceRegex` 降级为在 DOM 里找 URL | 本机 Chrome/Edge |
| **L3 CDP 渲染（可选）** | `webJs` 页面内注入取返回值、`sourceRegex` 真·子资源拦截 | `playwright-core` |
| **L4 桌面 WebViewProvider 桥** | 最忠实（真 WebView，可人工过验证码） | Electron 外壳 |
| **R 远端渲染服务** | 任意自建 browserless/puppeteer | `YUEDU_RENDER_URL` |

开关：`YUEDU_CHROMIUM_PATH`（缺省自动探测：chrome-headless-shell → 完整 Chromium → 系统 Chrome → Edge）·
`YUEDU_SYNC_RENDER=0/1`（L1 脚本内同步渲染，测试环境默认关）· 引擎触发点 = URL 尾巴 `,{"webView":true}` / `,{"webJs":"…"}`。

**四个实测坑（已固化在代码注释）**：
① `--headless=new` + `--dump-dom` **恒返回空** ⇒ 用 `chrome-headless-shell` 或 `--headless=old`；
② `--virtual-time-budget` 在 **hash 路由 SPA** 上返回空 DOM（rooturl ✅ / hashurl ❌）；
③ spawn 时 **stderr 设 ignore 会让 Chromium 提前退出**（stdout 变空）⇒ 必须保留 pipe；
④ 残留 Chromium 进程占用 profile 会让下次启动挂住 ⇒ 每次用独立临时 profile 并清理。

**仍不可替代**：`callBackJs`（WebView 事件回调）、`payAction`（支付页交互）⇒ 仅桌面端 L4 + 人工。

### 5.1 `java.*` 里依赖 Android 的 API：适配状态

| java API | Web/服务端适配 |
|---|---|
| `java.webView` / `startBrowser` / `startBrowserAwait` | 分层渲染器（L1 同步 / L2 无头 Chromium）；返回 StrResponse 兼容对象 |
| `java.webViewGetSource` | 渲染后在 DOM 里正则找 URL（L2 降级）；真·子资源拦截需 L3 |
| `java.open(type,...)` | Web 端把按钮 action 映射到**站内登录流程**；其他 type 暂不处理 |
| `java.getVerificationCode` | 无法自动 ⇒ 桌面端 + 人工 |
| `java.openVideoPlayer` | 前端 Artplayer（引擎只返回直链） |
| `java.toast/longToast/log` | 空实现（服务端无 UI） |
| `java.getReadBookConfig/get7z*/downloadFile` 等 | 服务端不适用 |

## 6. 脚本内 HTTP 必须走 URL 构造层

`java.ajax/get/post/ajaxAll` 收到的是**源脚本自己拼**的串，天然带 Legado 的 URL 约定
（实现：`core/src/net/url-prep.ts`，**L1 与 worker 共用同一份源码**）：

| 约定 | 语义 | 源码依据 |
|---|---|---|
| `{{expr}}` | 内嵌 **JS 表达式**求值（`page`/`key`/`source` 是求值期绑定） | `AnalyzeUrl.kt:200-212` |
| `<1,2,3>` | 页码模式：取当前 `page`，越界取最后一段 | `AnalyzeUrl.kt:213-223` |
| `,{…}` 尾巴 | `UrlOption`：`method`/`headers`/`body`/`charset`/`retry`/`webView`/`webJs`/`js`/`bodyJs` | `AnalyzeUrl.kt:232-278` |
| 相对路径 | 按**当前页** `baseUrl` 绝对化 | `NetworkUtils.getAbsoluteURL` |

**为什么重要**：绿柠小说的 `java.ajaxAll([...])` 每项形如 `url,{"body":"id=60&page={{page}}","method":"POST"}`
—— 不解析就等于「把整串当 GET URL」，25 个子分类全丢。

**坑**：① **绝对化不能用 `new URL()`**（沙箱把 `URL` shim 挂到 `globalThis`，宿主闭包会被劫持）
⇒ 用纯字符串拼装；② `URL_PREP_SOURCE` 是源码字符串，**注释里不能出现反引号**；
③ worker 侧不要手抄实现，直接注入同一份源码。

## 7. 空结果要能解释「为什么空」

列表为空时引擎带出 `UnifiedListResult.hint`（站点返回的**短非 HTML 文本**，如 `{"Status":"Unauthorized"}`），
前端显示「站点返回：…」以区分：源失效/需登录 · 伪 URL 页 · 规则不匹配（响应是正常大页面 ⇒ **不猜**，hint 为 undefined）。

登录失败同理：`needBrowser` **只在错误本身指向浏览器 API** 时才为 true（静态扫「脚本里出现过 startBrowser」会误判）。

## 8. 源登录（`loginUrl` / `loginUi`）

| 形态 | 覆盖（484 源） | 处理 |
|---|---|---|
| `loginUrl` = 登录页链接 | 52 | `kind='url'` → 前端打开登录页（人工/验证码） |
| `loginUrl` = JS 脚本 | 42 | `kind='js'/'ui'` → 服务端执行 `loginJs + login.apply(this)` |
| `loginUrl` = 源阅 JSON | 6 | 同 url |
| `loginUi` = JSON 数组(v1) | 28 | text/password 表单 + button/toggle 动作 |
| `loginUi` = `@js:`(v1) | 8 | 先求值得到行 |
| `loginUi` v2 | **0** | **不实现**（按需） |

**引擎语义**：① 表单优先（返回 `action='form'` + fields）；② 按钮动作 `req.loginAction` → 执行 `loginJs + action`；
③ 绑定 `result`(= 已存登录信息 ⊕ 表单值) / `source` / `java` / `book` / `chapter`；
④ `getLoginInfoMap/putLoginInfo/removeLoginInfo`（按源持久化）；⑤ `putLoginHeader/getLoginHeader` → **注入后续所有请求**
（在源 header 之后 putAll ⇒ 覆盖同名项）；⑥ 脚本要真浏览器 ⇒ 记录 `onBrowserOpen`，返回 `action='browser'` + url；
⑦ `DELETE /api/sources/:id/login` = 登录信息 + 登录头 + Cookie 三清。

**请求前必须 prime**（`primeSourceState`）：源变量 + 登录信息 + 登录头一次性注入 `ctx.variables`
—— 很多源在**普通请求的规则脚本**里就读登录信息/登录头（如签名 `logintoken`）。

> 交互式登录窗口（人工登录/验证码 → Cookie 自动回传）的机制与四个坑，见 `handover-manual.md` 与
> `../archive/引擎接入规范-snapshot-20260928.md`。

## 9. Rhino → V8 语法兼容（隐藏坑）

Rhino 允许**数组解构形参不加括号**（`[['男频','1']].map([title,id] => …)`），V8 报
`SyntaxError: Malformed arrow function parameter list`。源作者在 Rhino 下写惯了这种形式。

处理：`normalizeRhinoSyntax(code)` 扫描时跳过字符串/模板串/正则/注释，只在「`[` 处于表达式起始位」且
「配对 `]` 后紧跟 `=>`」时补成 `([...]) =>`；脚本主体与 `jsLib` 都过这一步。
`parseExploreKinds` 的 catch **不再静默** ⇒ 产出 `{title:'ERROR:<原因>', type:'text'}` 分类 + 服务端 warn
（前端看到不可点的 ERROR 标签，而不是一片空白）。实测：该番茄源修前 0 条 → 修后 **462 条**。

## 10. 用户源持久化与导入

- **两套源**：文件源（`data/sources/book-482/*.json`，id = 文件名）与用户源（界面粘贴/上传/URL 导入/新建）。
- 用户源 + 文件源开关存 `data/imported-sources.json`（`sources` / `removed` 墓碑 / `states`）；
  启动时在 `loadDir` **之后**回灌（同 id 以文件源优先）。**删除用墓碑**（不删磁盘文件），
  `POST /api/sources/restore-removed` 一键恢复。
- **统一落盘入口** `persistSource(id)`：raw 有文件写文件、无文件写覆盖层，**两种情况都记 state**。
- 导入解析放**服务端**（`facade/src/importer.ts`，纯函数 + 单测）：预览与入库用**同一份**识别/去重规则
  （否则「预览说 29 条新增、点导入却 0 条」）。支持 Legado 书源 / MacCMS 源 / `name,apiUrl` 清单；
  **没有 TVBox 引擎**故不支持 TVBox 配置，XML/RSS 如实拒绝。
- ⚠️ **入库 id 必须路由安全**：`bookSourceUrl` 直接当 id 会带 `/`、`:`，而所有接口是 `/api/sources/:id/...`
  ⇒ 删除/开关/校验/登录/源变量全部 404。规则同文件源：**非 `[A-Za-z0-9_.-]` 逐字符换成 `_`**。
- ⚠️ **路径坑**：`REPO_ROOT` 别用 `path.resolve(__dirname,'../../..')`（bundle 下会落盘根）⇒ 用 `findRepoRoot()`
  （向上找 `pnpm-workspace.yaml`），数据目录统一 `DATA_DIR`。

## 11. 新引擎接入 checklist

1. 新建 `packages/engine-<name>`，只依赖 `@yuedu/core`；`kind` 唯一；在 `apps/server` 注册进 registry。
2. `detect()` 用**源配置的排他特征**判定（legado: `bookSourceUrl`+`ruleSearch`；maccms: `apiUrl`；rss: `feedUrl`/`rssUrl`），
   避免误判已有源。
3. `compile()` 输出 `TRule` + `ValidationIssue[]`；旧格式在此做迁移（参考 `engine-legado/src/legacy`）。
4. 实现 `capabilities` 里声明的方法；未实现的 capability **直接不声明**（facade 自动跳过）。
5. 补测试：`compile` 正/负例 + 每个 capability ≥ 1 例（mock http 或 fixture），并跑
   `node scripts/gen-capability-matrix.mjs` 更新对照矩阵。
6. 真实源验证：至少 1 个可用源端到端（列表/详情/正文/发现），把结论写进当日记录。

## 12. 已知的统一层缺口（后续排期）

- `UnifiedItem.layout` 只有 `grid-card / wide-card / text-row`；RSS 的「时间线」、海阔的「瀑布流」需新增枚举 + UI 注册表条目。
- 分页只有 `page/hasMore`；RSS 的「游标分页」需新增 `page.cursor`。
- 订阅（收藏）与阅读进度模型未进契约（现各自在 app 内置）；多引擎统一后再抽。

> 全文（含 `loginUrl` 三形态实证、CDP 登录窗口四坑、导入格式表决、big-file 采样策略等细节）
> 见 `../archive/引擎接入规范-snapshot-20260928.md`。
