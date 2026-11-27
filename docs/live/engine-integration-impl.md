# Engine-Integration-Spec 引擎接入规范（适配落地细节）

> 主题分册（`#263` 2026-10-06）：承接 [`engine-integration-spec.md`](engine-integration-spec.md)（契约面）。
> 本文 = 渲染分层 / 脚本内 HTTP / 空结果 hint / 源登录 / Rhino 兼容 / 用户源持久化。
> 全文快照 → `../archive/engine-integration-spec-full-20261006.md`；
> 「CDP 登录窗口四坑 / 导入格式表决 / big-file 采样」等细案见 `../archive/引擎接入规范-snapshot-20260928.md`。

## 5. WebView 依赖字段的分层替代

| 层 | 覆盖 | 依赖 |
|---|---|---|
| **L1 静态抓取** | 无 JS 依赖的页面 | 无 |
| **L2 无头 Chromium `--dump-dom`** | `java.webView` / `startBrowserAwait` / `webViewGetSource` 的「取渲染后 DOM」；`sourceRegex` 降级为在 DOM 里找 URL | 本机 Chrome/Edge |
| **L3 CDP 渲染（可选）** | `webJs` 页面内注入取返回值、`sourceRegex` 真·子资源拦截 | `playwright-core` |
| **L4 桌面 WebViewProvider 桥** | 最忠实（真 WebView，可人工过验证码） | Electron 外壳 |
| **R 远端渲染服务** | 任意自建 browserless/puppeteer | `YUEDU_RENDER_URL` |

开关：`YUEDU_CHROMIUM_PATH`（缺省自动探测：chrome-headless-shell → 完整 Chromium → 系统 Chrome → Edge）·
`YUEDU_SYNC_RENDER=0/1`（L1 脚本内同步渲染，测试环境默认关）· 引擎触发点 = URL 尾巴 `,{"webView":true}` /
`,{"webJs":"…"}`。
**四个实测坑**（已固化在代码注释）：① `--headless=new` + `--dump-dom` **恒返回空** ⇒ 用 `chrome-headless-shell`
或 `--headless=old`；② `--virtual-time-budget` 在 **hash 路由 SPA** 上返回空 DOM（rooturl ✅ / hashurl ❌）；
③ spawn 时 **stderr 设 ignore 会让 Chromium 提前退出**（stdout 变空）⇒ 必须保留 pipe；④ 残留 Chromium 占
profile 会让下次启动挂住 ⇒ 每次用独立临时 profile 并清理。**仍不可替代**：`callBackJs`（WebView 事件回调）·
`payAction`（支付页交互）⇒ 仅桌面端 L4 + 人工。

**`java.*` 里依赖 Android 的 API 适配**：`java.webView`/`startBrowser*` → 分层渲染器（返回 StrResponse 兼容对象）·
`java.webViewGetSource` → 渲染后 DOM 里正则找 URL（真·子资源拦截需 L3）· `java.open(type,…)` → Web 端映射到**站内
登录流程**（其余 type 暂不处理）· `java.getVerificationCode` → 无法自动 ⇒ 桌面端 + 人工 · `java.openVideoPlayer`
→ 前端 Artplayer（引擎只返回直链）· `java.toast/longToast/log` → 空实现（服务端无 UI）·
`java.getReadBookConfig/get7z*/downloadFile` → 服务端不适用。

## 6. 脚本内 HTTP 必须走 URL 构造层

`java.ajax/get/post/ajaxAll` 收到的是**源脚本自己拼**的串，天然带 Legado 的 URL 约定（实现：
`core/src/net/url-prep.ts`，**L1 与 worker 共用同一份源码**）：

| 约定 | 语义 | 源码依据 |
|---|---|---|
| `{{expr}}` | 内嵌 **JS 表达式**求值（`page`/`key`/`source` 是求值期绑定） | `AnalyzeUrl.kt:200-212` |
| `<1,2,3>` | 页码模式：取当前 `page`，越界取最后一段 | `AnalyzeUrl.kt:213-223` |
| `,{…}` 尾巴 | `UrlOption`：`method`/`headers`/`body`/`charset`/`retry`/`webView`/`webJs`/`js`/`bodyJs` | `AnalyzeUrl.kt:232-278` |
| 相对路径 | 按**当前页** `baseUrl` 绝对化 | `NetworkUtils.getAbsoluteURL` |

**为什么重要**：绿柠小说的 `java.ajaxAll([...])` 每项形如 `url,{"body":"id=60&page={{page}}","method":"POST"}`
—— 不解析就等于「把整串当 GET URL」，25 个子分类全丢。
**坑**：① **绝对化不能用 `new URL()`**（沙箱把 `URL` shim 挂到 `globalThis`，宿主闭包会被劫持）⇒ 用纯字符串拼装；
② `URL_PREP_SOURCE` 是源码字符串，**注释里不能出现反引号**；③ worker 侧不要手抄实现，直接注入同一份源码。

## 7. 空结果要能解释「为什么空」；登录失败要能分辨

列表为空时引擎带出 `UnifiedListResult.hint`（站点返回的**短非 HTML 文本**，如 `{"Status":"Unauthorized"}`），前端
显示「站点返回：…」以区分：源失效/需登录 · 伪 URL 页 · 规则不匹配（响应是正常大页面 ⇒ **不猜**，hint 为 undefined）。
登录失败同理：`needBrowser` **只在错误本身指向浏览器 API** 时才为 true（静态扫「脚本里出现过 startBrowser」会误判）。

## 8. 源登录（`loginUrl` / `loginUi`）

| 形态 | 覆盖（484 源） | 处理 |
|---|---|---|
| `loginUrl` = 登录页链接 / 源阅 JSON | 58 | `kind='url'` → 前端打开登录页（人工/验证码） |
| `loginUrl` = JS 脚本 | 42 | `kind='js'/'ui'` → 服务端执行 `loginJs + login.apply(this)` |
| `loginUi` = JSON 数组(v1) / `@js:`(v1) | 36 | text/password 表单 + button/toggle 动作；`@js:` 先求值得到行 |
| `loginUi` v2 | **0** | **不实现**（按需） |

**引擎语义**：① 表单优先（返回 `action='form'` + fields）；② 按钮动作 `req.loginAction` → 执行 `loginJs + action`；
③ 绑定 `result`(= 已存登录信息 ⊕ 表单值) / `source` / `java` / `book` / `chapter`；④ `getLoginInfoMap/putLoginInfo/
removeLoginInfo`（按源持久化）；⑤ `putLoginHeader/getLoginHeader` → **注入后续所有请求**（在源 header 之后 putAll
⇒ 覆盖同名项）；⑥ 脚本要真浏览器 ⇒ 记录 `onBrowserOpen`，返回 `action='browser'` + url；⑦ `DELETE /api/sources/:id/login`
= 登录信息 + 登录头 + Cookie 三清。
**请求前必须 prime**（`primeSourceState`）：源变量 + 登录信息 + 登录头一次性注入 `ctx.variables` —— 很多源在
**普通请求的规则脚本**里就读登录信息/登录头（如签名 `logintoken`）。

## 9. Rhino → V8 语法兼容（隐藏坑）

Rhino 允许**数组解构形参不加括号**（`[['男频','1']].map([title,id] => …)`），V8 报 `SyntaxError`。处理：
`normalizeRhinoSyntax(code)` 扫描时跳过字符串/模板串/正则/注释，只在「`[` 处于表达式起始位」且「配对 `]` 后紧跟
`=>`」时补成 `([...]) =>`；脚本主体与 `jsLib` 都过这一步。`parseExploreKinds` 的 catch **不再静默** ⇒ 产出
`{title:'ERROR:<原因>', type:'text'}` 分类 + 服务端 warn（前端看到不可点的 ERROR 标签，而不是空白）。
实测：该番茄源修前 0 条 → 修后 **462 条**。

## 10. 用户源持久化与导入

- ★ **`#651` 起只有一处存储**：`data/yuedu.db` 的 `sources` / `sources_trash`（SQLite，对齐上游
  `book_sources` 表）。**唯一标识 = `identity`（=`bookSourceUrl`）**，部分唯一索引强制同源只有一条；
  `id` 只是路由别名。旧的「目录 1 源 1 文件（id=文件名）+ `imported-sources.json` 覆盖层」已退役
  （同源会两处各存一份、id 不同 ⇒ 「按名字找不到源」的根因）。
- **删除 = 整行进回收站**（raw 一起搬）⇒ 任何源都可 `POST /api/sources/restore-removed` 恢复；
  不再区分「文件源/用户源」。**统一落盘入口** `persistSource(id)` → `sourceLayer.remember+persist`。
- 语料：`data/seed/bookSource.json`（单个 Legado 数组；**不入库，本地自备**）；空库时自动铺底，缺失则空库启动并告警。查找/导出用
  `npx tsx scripts/src.mts find|show|export`（人和 agent 都走这一条）。
- 导入解析放**服务端**（`facade/src/importer.ts`，纯函数 + 单测）：预览与入库用**同一份**识别/去重规则（否则
  「预览说 29 条新增、点导入却 0 条」）。支持 Legado 书源 / MacCMS 源 / `name,apiUrl` 清单；**没有 TVBox 引擎**
  故不支持 TVBox 配置，XML/RSS 如实拒绝。
- ⚠️ **入库 id 必须路由安全**：`bookSourceUrl` 直接当 id 会带 `/`、`:`，而所有接口是 `/api/sources/:id/...` ⇒
  删除/开关/校验/登录/源变量全部 404。规则同文件源：**非 `[A-Za-z0-9_.-]` 逐字符换成 `_`**。
- ⚠️ **路径坑**：`REPO_ROOT` 别用 `path.resolve(__dirname,'../../..')`（bundle 下会落盘根）⇒ 用 `findRepoRoot()`
  （向上找 `pnpm-workspace.yaml`），数据目录统一 `DATA_DIR`。
