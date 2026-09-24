# Legado 能力对照矩阵（自动生成）

> 生成时间：2026-09-20T04:09:46.184Z　生成脚本：`scripts/gen-capability-matrix.mjs`  
> 状态含义：**声明** = 类型里有该字段；**迁移** = field-map 里做了旧→新映射；**管线消费** = engine.ts 实际读取并执行该规则。  
> 关键结论：字段「声明/迁移」齐 ≠ 引擎「消费」齐——nextTocUrl/nextContentUrl 就是声明+迁移都有、但管线从未消费的例子。

## 1. 书源规则字段

> 状态口径：**管线消费 ✅** = engine.ts 真读该字段；**服务端 ✅** = 元数据/开关类由 `apps/server` 输出给前端（本就不该出现在引擎里）；  
> **🚫** = 有意不实现（Android/需人工）；**⏸** = 数据集 0 覆盖、按需再做；**❌** = **真缺口**。

### BookSource（27 字段：真缺口 0，其余未消费均有意为之/服务端消费）

| 字段                  | 类型声明 | 迁移映射 | 管线消费 | 备注                |
| ------------------- | ---- | ---- | ---- | ----------------- |
| `bookSourceUrl`     | ✅    | ✅    | ✅    |                   |
| `bookSourceName`    | ✅    | ✅    | ✅    |                   |
| `bookSourceGroup`   | ✅    | ✅    | ✅    |                   |
| `bookSourceType`    | ✅    | ✅    | ✅    |                   |
| `bookUrlPattern`    | —    | ✅    | ❌    | ⏸ 低优先             |
| `customOrder`       | —    | ✅    | ❌    |                   |
| `enabled`           | —    | ✅    | ✅    |                   |
| `enabledExplore`    | ✅    | —    | ✅    |                   |
| `loginCheckJs`      | —    | ✅    | ✅    |                   |
| `coverDecodeJs`     | ✅    | ✅    | ✅    |                   |
| `bookSourceComment` | —    | ✅    | ✅    |                   |
| `variableComment`   | —    | —    | ❌    |                   |
| `lastUpdateTime`    | —    | —    | ❌    |                   |
| `respondTime`       | —    | —    | ❌    |                   |
| `weight`            | —    | —    | ❌    |                   |
| `exploreUrl`        | ✅    | ✅    | ✅    |                   |
| `exploreScreen`     | —    | —    | ❌    | ⏸ 0 覆盖            |
| `ruleExplore`       | ✅    | —    | ✅    |                   |
| `searchUrl`         | ✅    | ✅    | ✅    |                   |
| `ruleSearch`        | ✅    | —    | ✅    |                   |
| `ruleBookInfo`      | ✅    | —    | ✅    |                   |
| `ruleToc`           | ✅    | —    | ✅    |                   |
| `ruleContent`       | ✅    | —    | ✅    |                   |
| `ruleReview`        | —    | —    | ❌    | ⏸ 0 覆盖            |
| `mainJs`            | —    | —    | ❌    | ⏸ 0 覆盖（属新引擎）      |
| `eventListener`     | —    | —    | ❌    | 🚫 Android 事件     |
| `customButton`      | —    | —    | ❌    | 🚫 Android 自定义 UI |

### TocRule（11 字段：真缺口 0，其余未消费均有意为之/服务端消费）

| 字段                 | 类型声明 | 迁移映射 | 管线消费 | 备注                |
| ------------------ | ---- | ---- | ---- | ----------------- |
| `preUpdateJs`      | ✅    | —    | ✅    |                   |
| `chapterList`      | ✅    | ✅    | ✅    |                   |
| `chapterName`      | ✅    | ✅    | ✅    |                   |
| `chapterUrl`       | ✅    | ✅    | ✅    |                   |
| `formatJs`         | ✅    | —    | ✅    |                   |
| `isVolume`         | ✅    | —    | ✅    |                   |
| `isVip`            | ✅    | —    | ✅    |                   |
| `isPay`            | ✅    | —    | ✅    |                   |
| `updateTime`       | ✅    | —    | ✅    |                   |
| `nextTocUrl`       | ✅    | ✅    | ✅    |                   |
| `jsonDeserializer` | —    | —    | ❌    | 🚫 非规则字段（Gson 样板） |

### ContentRule（12 字段：真缺口 0，其余未消费均有意为之/服务端消费）

| 字段                 | 类型声明 | 迁移映射 | 管线消费 | 备注                |
| ------------------ | ---- | ---- | ---- | ----------------- |
| `content`          | ✅    | ✅    | ✅    |                   |
| `subContent`       | ✅    | —    | ✅    |                   |
| `title`            | ✅    | —    | ✅    |                   |
| `nextContentUrl`   | ✅    | ✅    | ✅    |                   |
| `webJs`            | ✅    | —    | ✅    |                   |
| `sourceRegex`      | ✅    | —    | ❌    |                   |
| `replaceRegex`     | ✅    | ✅    | ✅    |                   |
| `imageStyle`       | ✅    | —    | ✅    |                   |
| `imageDecode`      | ✅    | —    | ✅    |                   |
| `payAction`        | ✅    | —    | ❌    | 🚫 需真机人工          |
| `callBackJs`       | ✅    | —    | ❌    | 🚫 需真机人工          |
| `jsonDeserializer` | —    | —    | ❌    | 🚫 非规则字段（Gson 样板） |

### BookInfoRule（13 字段：真缺口 0，其余未消费均有意为之/服务端消费）

| 字段                 | 类型声明 | 迁移映射 | 管线消费 | 备注                |
| ------------------ | ---- | ---- | ---- | ----------------- |
| `init`             | —    | ✅    | ✅    |                   |
| `name`             | ✅    | ✅    | ✅    |                   |
| `author`           | ✅    | ✅    | ✅    |                   |
| `intro`            | ✅    | ✅    | ✅    |                   |
| `kind`             | ✅    | ✅    | ✅    |                   |
| `lastChapter`      | ✅    | ✅    | ✅    |                   |
| `updateTime`       | ✅    | —    | ✅    |                   |
| `coverUrl`         | ✅    | ✅    | ✅    |                   |
| `tocUrl`           | ✅    | ✅    | ✅    |                   |
| `wordCount`        | ✅    | —    | ✅    |                   |
| `canReName`        | —    | —    | ❌    | 🚫 Android 重命名    |
| `downloadUrls`     | —    | —    | ❌    | 🚫 依赖 Android 下载  |
| `jsonDeserializer` | —    | —    | ❌    | 🚫 非规则字段（Gson 样板） |

### SearchRule（2 字段：真缺口 1，其余未消费均有意为之/服务端消费）

| 字段                 | 类型声明 | 迁移映射 | 管线消费 | 备注                |
| ------------------ | ---- | ---- | ---- | ----------------- |
| `checkKeyWord`     | ✅    | —    | ❌    | ❌ 真缺口（低影响）        |
| `jsonDeserializer` | —    | —    | ❌    | 🚫 非规则字段（Gson 样板） |

### ExploreRule（1 字段：真缺口 0，其余未消费均有意为之/服务端消费）

| 字段                 | 类型声明 | 迁移映射 | 管线消费 | 备注                |
| ------------------ | ---- | ---- | ---- | ----------------- |
| `jsonDeserializer` | —    | —    | ❌    | 🚫 非规则字段（Gson 样板） |

> **规则字段真缺口合计：1** —— SearchRule.checkKeyWord

## 2. Java API（JsExtensions.kt，共 74）

> **🚫** = Android 专有/已有等价能力，有意不实现；**⏸** = 罕用按需；**❌** = 真缺口（备注里给了影响面）。

| API                            | 我方实现 | 备注                               |
| ------------------------------ | ---- | -------------------------------- |
| `java.ajax`                    | ✅    |                                  |
| `java.ajaxAll`                 | ✅    |                                  |
| `java.ajaxTestAll`             | ❌    | ❌ 真缺口（校验多 URL 试通）                |
| `java.androidId`               | ✅    |                                  |
| `java.base64Decode`            | ✅    |                                  |
| `java.base64DecodeToByteArray` | ✅    |                                  |
| `java.base64Encode`            | ✅    |                                  |
| `java.bytesToStr`              | ✅    |                                  |
| `java.cacheFile`               | ❌    | 🚫 Android 缓存文件                  |
| `java.connect`                 | ✅    |                                  |
| `java.deleteFile`              | ❌    | 🚫 Android 文件                    |
| `java.downloadFile`            | ❌    | 🚫 Android 下载                    |
| `java.encodeURI`               | ✅    |                                  |
| `java.functionThisObj`         | ❌    | ⏸ 罕用                             |
| `java.get`                     | ✅    |                                  |
| `java.get7zByteArrayContent`   | ❌    | 🚫 Android 归档                    |
| `java.get7zStringContent`      | ❌    | 🚫 Android 归档                    |
| `java.getCookie`               | ✅    |                                  |
| `java.getFile`                 | ❌    | 🚫 Android 文件                    |
| `java.getRarByteArrayContent`  | ❌    | 🚫 Android 归档                    |
| `java.getRarStringContent`     | ❌    | 🚫 Android 归档                    |
| `java.getReadBookConfig`       | ❌    | 🚫 Android 阅读设置                  |
| `java.getReadBookConfigMap`    | ❌    | 🚫 Android 阅读设置                  |
| `java.getSource`               | ❌    | ❌ 真缺口（低影响）                       |
| `java.getTag`                  | ❌    | ❌ 真缺口（低影响）                       |
| `java.getThemeConfig`          | ❌    | 🚫 Android 主题配置                  |
| `java.getThemeConfigMap`       | ❌    | 🚫 Android 主题配置                  |
| `java.getThemeMode`            | ❌    | 🚫 Android 主题配置                  |
| `java.getTxtInFolder`          | ❌    | 🚫 Android 目录                    |
| `java.getVerificationCode`     | ❌    | 🚫 需真机人工（验证码）                    |
| `java.getWebViewUA`            | ✅    |                                  |
| `java.getZipByteArrayContent`  | ❌    | 🚫 Android 归档                    |
| `java.getZipStringContent`     | ❌    | 🚫 Android 归档                    |
| `java.head`                    | ✅    |                                  |
| `java.hexDecodeToByteArray`    | ✅    |                                  |
| `java.hexDecodeToString`       | ✅    |                                  |
| `java.hexEncodeToString`       | ✅    |                                  |
| `java.htmlFormat`              | ❌    | ❌ 真缺口（低影响）                       |
| `java.importScript`            | ❌    | ⏸ 罕用（远程脚本导入）                     |
| `java.lock`                    | ❌    | ❌ 真缺口（并发锁）                       |
| `java.log`                     | ✅    |                                  |
| `java.logType`                 | ❌    | ⏸ 内部日志开关                         |
| `java.longToast`               | ✅    |                                  |
| `java.openUrl`                 | ❌    | 🚫 等价能力已有（前端打开页面）                |
| `java.openVideoPlayer`         | ❌    | 🚫 等价能力已有（前端播放器）                 |
| `java.parseJsRequestHeaders`   | ❌    | ⏸ 罕用                             |
| `java.post`                    | ✅    |                                  |
| `java.queryBase64TTF`          | ❌    | ❌ 真缺口（字体反爬）                      |
| `java.queryTTF`                | ❌    | ❌ 真缺口（字体反爬）                      |
| `java.randomUUID`              | ✅    |                                  |
| `java.readFile`                | ❌    | 🚫 Android 文件                    |
| `java.readTxtFile`             | ❌    | 🚫 Android 文件                    |
| `java.replaceFont`             | ❌    | ❌ 真缺口（字体反爬）                      |
| `java.s2t`                     | ✅    |                                  |
| `java.showBrowser`             | ❌    | 🚫 等价能力已有（登录窗口 / action=browser） |
| `java.singleFlight`            | ❌    | ❌ 真缺口（并发去重）                      |
| `java.sourceConcurrencyKey`    | ❌    | ❌ 真缺口（源级并发键）                     |
| `java.startBrowser`            | ✅    |                                  |
| `java.startBrowserAwait`       | ✅    |                                  |
| `java.strToBytes`              | ✅    |                                  |
| `java.t2s`                     | ✅    |                                  |
| `java.tick`                    | ❌    | ❌ 真缺口（限流等待）                      |
| `java.timeFormat`              | ✅    |                                  |
| `java.timeFormatUTC`           | ✅    |                                  |
| `java.toNumChapter`            | ✅    |                                  |
| `java.toURL`                   | ❌    | ❌ 真缺口（低影响）                       |
| `java.toast`                   | ✅    |                                  |
| `java.un7zFile`                | ❌    | 🚫 Android 归档                    |
| `java.unArchiveFile`           | ❌    | 🚫 Android 归档                    |
| `java.unrarFile`               | ❌    | 🚫 Android 归档                    |
| `java.unzipFile`               | ❌    | 🚫 Android 归档                    |
| `java.webView`                 | ✅    |                                  |
| `java.webViewGetOverrideUrl`   | ❌    | 🚫 Android WebView               |
| `java.webViewGetSource`        | ✅    |                                  |

> **Java API 真缺口合计：12**：ajaxTestAll、getSource、getTag、htmlFormat、lock、queryBase64TTF、queryTTF、replaceFont、singleFlight、sourceConcurrencyKey、tick、toURL  
> 其中影响面最大的三个是**字体反爬三件套**（`queryTTF`/`queryBase64TTF`/`replaceFont`）与**并发控制四件套**（`singleFlight`/`lock`/`tick`/`sourceConcurrencyKey`）。

## 3. AnalyzeRule 公开方法（共 34）

> Legado `bindings["java"] = this` → 这些方法**脚本可直接调**。下表按「脚本可见性」归因：  
> **🔧 内部实现** = 我方在 `core/selector/*` 有等价逻辑、且源脚本从不按该名调用；**✅** = 已作为 java API 暴露；**❌** = 真缺口。

| 方法                            | 我方实现 | 备注                       |
| ----------------------------- | ---- | ------------------------ |
| `ajax`                        | ✅    |                          |
| `compileRegexCache`           | ❌    | 🔧 内部实现                  |
| `compileScriptCache`          | ❌    | 🔧 内部实现                  |
| `evalJS`                      | ❌    | 🔧 内部实现（= 我方 jsEval）     |
| `get`                         | ✅    |                          |
| `getAnalyzeByJSonPath`        | ❌    | 🔧 内部实现                  |
| `getAnalyzeByJSoup`           | ❌    | 🔧 内部实现                  |
| `getAnalyzeByXPath`           | ❌    | 🔧 内部实现                  |
| `getElement`                  | ✅    |                          |
| `getElements`                 | ✅    |                          |
| `getElementsRaw`              | ❌    | 🔧 内部实现                  |
| `getOrCreateSingleSourceRule` | ❌    | 🔧 内部实现                  |
| `getParamSize`                | ❌    | 🔧 内部实现                  |
| `getSource`                   | ❌    | ❌ 真缺口（低影响）               |
| `getString`                   | ✅    |                          |
| `getStringList`               | ✅    |                          |
| `getTag`                      | ❌    | ❌ 真缺口（低影响）               |
| `getWebJsResult`              | ❌    | ⏸ 依赖 L3 渲染               |
| `isRule`                      | ❌    | ❌ 真缺口（低影响）               |
| `makeUpRule`                  | ❌    | 🔧 内部实现                  |
| `put`                         | ✅    |                          |
| `putRule`                     | ❌    | ❌ 真缺口（低影响）               |
| `reGetBook`                   | ❌    | ⏸ App 刷新语义，服务端每次请求都是新鲜抓取 |
| `refreshTocUrl`               | ❌    | ⏸ 同上                     |
| `replaceRegex`                | ❌    | ❌ 真缺口（低影响）               |
| `setBaseUrl`                  | ❌    | ❌ 真缺口（低影响）               |
| `setContent`                  | ✅    |                          |
| `setLocal`                    | ❌    | ❌ 真缺口（低影响）               |
| `setRedirectUrl`              | ❌    | ❌ 真缺口（低影响）               |
| `setRuleName`                 | ❌    | ❌ 真缺口（低影响）               |
| `splitPutRule`                | ❌    | 🔧 内部实现                  |
| `splitRegex`                  | ❌    | 🔧 内部实现                  |
| `splitSourceRule`             | ❌    | 🔧 内部实现                  |
| `splitSourceRuleCacheString`  | ❌    | 🔧 内部实现                  |

> **AnalyzeRule 真缺口合计：9**（均为低频脚本 API，不影响常规源的 search/detail/toc/content 链路）


## 4. 高优先级缺口清单（按 Web 全链路影响排序）

| 优先级 | 缺口                                                                           | 状态                 | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |             |
| --- | ---------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| P0  | **ctx.storage 必须共享（跨请求持久）**                                                  | ✅ 已修复              | hub 此前**每个请求 new 一个内存 store** → 源变量（七猫分组）、发现页 infoMap 等「按源状态」请求结束即丢，表现为「切分组后再点二级控件又跳回默认」。现 hub 持有单一 storage（`HubOptions.storage` 可注入 `createFileKeyValueStore`），服务端落盘 `data/kv.json`；动作结束后把引擎写入的源变量同步回 hub。新增 3 个 facade 测试（跨请求存活 / 按源隔离 / 变量写回）                                                                                                                                                                                                                                                                                                                                |             |
| P1  | **登录脚本形态判定（js-browser 误判）**                                                  | ✅ 已修复              | 静态正则扫全脚本命中 `startBrowser` 就判定「需浏览器」并直接拒绝——七猫的 `login()` 是纯本地函数，`startBrowser` 只在无关的 `gx()/my()` 里 → 明明配了 loginUrl 却提示「未配置登录」。现**一律先尝试服务端执行**（对齐 `BaseSource.login()` 的 `login.apply(this)`），失败且提到 WebView 才提示桌面端；Web 端也不再用不存在的 `plan.ok` 判断                                                                                                                                                                                                                                                                                                                                     |             |
| P1  | **发现页默认选中第一个分类**                                                             | ✅ 已实现（用户指定 UX）     | Legado 是「点了才加载」；按用户要求改为：选源后自动选中并加载**第一个有效分类**（跳过分组头/交互控件），内容卡片立刻可见。只对「源级重置」（首次进入/换源/刷新分类）触发，交互控件改值不触发，避免打断浏览。另：清空筛选改为「再点一次已选中分类」                                                                                                                                                                                                                                                                                                                                                                                                                                                |             |
| P0  | **Rhino→V8 语法兼容（`[a,b] =>` 裸数组解构形参）**                                        | ✅ 已实现              | `core/selector/js.ts normalizeRhinoSyntax`（跳过字符串/模板串/正则/注释，仅当 `[` 在表达式起始位且配对 `]` 后紧跟 `=>` 时补括号；jsLib 同处理）。实测番茄系聚合源：修前 exploreUrl 整段语法错→分类 0 条，修后 **462 条**。同时 `parseExploreKinds` 的 catch 改为对齐 Legado 产出 `ERROR:…` 分类（不再静默空）                                                                                                                                                                                                                                                                                                                                                    |             |
| P0  | **用户源持久化（界面导入的源重启不丢 + 删除可恢复）**                                               | ✅ 已实现              | `apps/server/src/source-overlay.ts` + `data/imported-sources.json`：用户源存整份 raw+state；文件源开关存 `states`（raw 里没有 enabled，用户改的开关要另行记）；删除用**墓碑**（不删磁盘文件），`POST /api/sources/restore-removed` 一键恢复。统一落盘入口 `persistSource(id)`。修复 `REPO_ROOT` 推算 bug（曾把文件写到盘根 F:/data）                                                                                                                                                                                                                                                                                                                   |             |
| P0  | **导入源：格式识别 + 预览 + 去重（粘贴/上传·拖拽/URL）**                                         | ✅ 已实现              | 解析在服务端 `packages/facade/src/importer.ts`（纯函数+单测，预览与入库同一份规则）；端点 `POST /api/sources/import-preview`、`/api/sources/import`（`{text}` 或 `{url}`，URL 由服务端抓取免 CORS）。支持 Legado 书源数组 / MacCMS 源 / **TVBox `sites` 展开**（只认 CMS 系接口，其余如实报错）；预览含引擎编译 dry-run 失败；\`dedupe=skip                                                                                                                                                                                                                                                                                                               | overwrite\` |
| P0  | **交互式登录窗口（人工登录/验证码 → Cookie 自动回传）**                                          | ✅ 已实现              | `apps/server/src/browser-login.ts`：本机有头 Chromium（独立临时 profile）+ `--remote-debugging-port=0` + **Node 内置 WebSocket 直连 CDP**（零 npm 依赖）→ 用户人工完成后 `Network.getAllCookies` 抓取并按域名筛选 → 合并进源 CookieStore → 关窗清理。端点：`POST/GET/DELETE /api/sources/:id/login/window`、`POST .../login/harvest`。为什么不是 iframe：跨站 iframe 读不到 cookie（同源 + 存储分区）。域名筛选纯逻辑在 `core/src/net/login-hosts.ts`（双向后缀匹配 + 主域 + 同名覆盖，5 例单测）。实测：本地可控站点 2 条 cookie 精确回传、源 hasCookie=true、抓取即关窗、清除生效                                                                                                                        |             |
| P1  | **loginUrl 只填域名的源（无登录按钮）**                                                   | ✅ 已实现              | 实测 11 个源（如 `https://ao3mirror.com`）只填站点根域名；点「登录」直接打开该网站做人工登录/安全验证（`kind=url` + 前端 `autoWindow`）。无协议裸域名也补 `https://` 后当登录页                                                                                                                                                                                                                                                                                                                                                                                                                                                       |             |
| P0  | **源登录：loginUrl 三形态 + loginUi v1 表单/按钮 + 登录头**                                | ✅ 已实现（v2 不做）       | 实测 484 源：loginUrl 100（52 登录页 / 42 脚本 / 6 JSON 配置）、loginUi 37（28 JSON 数组 / 8 `@js:`）、**LoginUiV2 0 覆盖 → 按需**。引擎对齐 `SourceLoginDialog`：①有 text/password 且无已存信息 → `action=form`+`fields` ②`req.loginAction` = 点击的按钮动作（绝对 URL 交前端打开，否则跑 `loginJs+action`）③绑定 `result`=登录信息 map、`source`、`java` ④登录信息 `getLoginInfoMap/putLoginInfo/removeLoginInfo` 按源持久化 ⑤**登录头 `putLoginHeader` 注入后续所有请求**（含 Cookie 同步进 CookieStore）⑥脚本调 `startBrowserAwait/webView` → `action=browser`+url 交前端打开 ⑦`DELETE /login` 三清。`EngineAction` 增加 `login`，source 桩补齐 6 个登录 API                              |             |
| P1  | **登录按钮（分类条上方、源名后）+ 登录对话框**                                                   | ✅ 已实现              | `apps/web/src/components/SourceLoginDialog.vue`：表单填写 / 按钮动作（↗ 打开页面）/ 打开登录页 / 重新检测 / 清除登录；按钮仅在源配了 loginUrl/loginUi 时出现（`GET /api/sources/:id/login` 的 kind）。发现页里的 `⚙登录`（action=`java.open('login')`）也走同一对话框                                                                                                                                                                                                                                                                                                                                                                      |             |
| —   | `LoginUiV2`（`{version:2}`，`loginUi(state)`/`loginAction(action,state,form)`） | ⏳ 按需               | 数据集 **0 覆盖** → 不实现（协议复杂：state/error/login/close 四命令 + RowUi 校验规则）；出现真实源再补                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |             |
| P0  | **脚本内 HTTP 的 URL 构造层（`{{}}` / `<1,2,3>` / `,{options}` / 相对化）**              | ✅ 已实现              | `core/src/net/url-prep.ts` 实现 `AnalyzeUrl.initUrl` 等价语义；`java.ajax/ajaxAll/get/post/head/getStrResponse/connect` 全量接入（L1 与 worker **共用同一份源码**，不再手抄副本）。此前只在「规则 URL」路径解析，脚本路径把整串丢给 HTTP 层 → **绿柠小说 25 个子分类全丢**（ajaxAll 元素带 `POST body`）、七猫 `ruleExplore` 的两处 `java.ajax(u,{headers})` 签名头发不出去。踩坑：绝对化不能用 `new URL()`（沙箱把 `URL` shim 挂 globalThis 会劫持宿主闭包）                                                                                                                                                                                                                          |             |
| P0  | **空结果原因透出（UnifiedListResult.hint）**                                          | ✅ 已实现              | 列表为空时带出站点返回的短非 HTML 文本（如 `{"Status":"Unauthorized"}`），前端显示「站点返回：…」。区分「源失效/需登录」「伪 URL 页 404」「解析不匹配（正常大页面不猜）」三类，避免静默空卡片                                                                                                                                                                                                                                                                                                                                                                                                                                                           |             |
| P1  | **登录 `needBrowser` 误报修正**                                                    | ✅ 已修复              | 静态扫描全脚本命中 `startBrowser` 就判「需浏览器」→ 七猫（`login()` 引用了**全数据集唯一且无定义**的 `this.setcsh`，`startBrowser` 只在无关函数里）被误报成「依赖浏览器，请用桌面端」，用户按提示也永远登不上。现：**一律先跑服务端登录**；`needBrowser` 仅当**错误本身**指向 WebView API 时为 true，脚本自身报错如实回传原文；Web 端也不再被方案的静态 `needBrowser` 短路                                                                                                                                                                                                                                                                                                                               |             |
| P0  | **发现页交互动作链：infoMap + 控件 action + 源变量**                                       | ✅ 已实现              | Legado `ExploreAdapter` 的完整链路：①改值写 `infoMap`（契约 `EXPLORE_INPUT_KEY`）②**执行控件 `action`**（契约 `EXPLORE_ACTION_KEY`，bindings 含 infoMap/source/java）③重跑 exploreUrl 脚本。关键缺口：源变量 `source.getVariable()/setVariable()`（Legado `BaseSource.variable`）此前只在单请求内存 → 七猫「选择分组」这类**把分组存源变量**的源切换无效；现按源持久化（storage `source-var:<sourceId>`，请求前 prime、写入后 persist），并把 `source` 绑定注入 exploreUrl 脚本。实测七猫：分组「📊 排行榜 → 📚 分类」分类列表从 男频推荐榜… 变为 现代言情/总裁豪门/职场情缘                                                                                                                                           |             |
| P0  | **视频类书源播放（play）**                                                            | ✅ 已实现              | Legado 视频源（bookSourceType=4/3/1）的「正文」即播放页：`play` 复用 content 管线取 `media.url`（含 `player_aaaa` 类 JS 配置解析），退化再从文本里正则取 m3u8/mp4/mpd/flv；capabilities 增加 `play`（此前前端播放页报 `UNSUPPORTED_ACTION@validate: play`）。实测电源先生：http 页 → `https://...../index.m3u8`（format=m3u8）                                                                                                                                                                                                                                                                                                                 |             |
| P1  | **发现页分类条：不注入「全部」/ 空占位卡**                                                     | ✅ 已修复              | ①「全部」是 UI 注入项，非源规则 → 已移除（legado 与 maccms 一致；清空筛选改为「再点一次已选分类」）；②分类区占位卡的 `v-else-if` 链在插入交互提示后被破坏，导致**有分类时也渲染一个空卡片条**（点分类消失、加载完又出现）→ 已修正为「确实无分类时才显示」                                                                                                                                                                                                                                                                                                                                                                                                                              |             |
| P0  | **exploreKinds 三种形态（数组字面量 / 单引号 / style 布局 / 分组头）**                          | ✅ 已实现              | BookSourceExtensions.kt:43-99 + ExploreKind + FlexChildStyle：①`@js:` 脚本 **return 真数组**（不 stringify）②JSON 数组串 ③**JS 对象字面量数组**（单引号、无引号键——GSON 宽松语义，此前 JSON.parse 直接失败 → 掉进文本切分 → 0 分类）④`名称::URL` 多行。新增：空 url / `type:"text"` = 分组标题（契约 `FilterOption.header`，UI 不可点）；`style.layout_flexGrow/layout_flexBasisPercent` 透传（契约 `FilterOption.layout`，Web 分类条按 0.25→窄、1→整行标题渲染）。实测永远漫画：50 分类（含 3 个分组头、50 项全带 layout）、日漫 47 条                                                                                                                                                           |             |
| P0  | **分类条「总是渲染」（单分类不自动加载）**                                                      | ✅ 已实现              | ExploreAdapter.upKindList：`kinds.forEach{...addView}` + `if (kinds.isEmpty()) return`——**只要有一个可点分类就渲染分类条**，内容由用户点击后加载；ExploreFragment 没有任何 count==1 自动加载分支。我们此前 `kinds.length > 1` 才返回 filters → 520diandu 这类「单元素数组」源分类条为空。已改为 `可点分类 ≥ 1 → 返回 filters`，纯模板（无可点项）仍按模板直接列书                                                                                                                                                                                                                                                                                                        |             |
| P0  | **发现页交互输入态（Legado infoMap）**                                                 | ✅ 已实现              | `InfoMap : MutableMap<String,String>`（按源持久）+ `ExploreAdapter` 的 `infoMap[title] = default ?: chars[0]` 播种 + `AnalyzeUrl` 的 `bindings["infoMap"]`。落地：契约 `EXPLORE_INPUT_KEY`（`filters.$input` = JSON）+ `makeInfoMapBinding`（Proxy 同时支持 `infoMap["频道"]` 方括号与 `get/put/size` Map API，直接读写持久 Map——JS `Map` 的方括号取值恒 undefined，故此前 `infoMap["频道"]` 永远取不到）+ 按源持久化（storage `explore-input:<sourceId>`）+ select/toggle 初值播种 + `java.refreshExplore()/searchBook()` 桩（服务端等价语义）。实测：网阅小说 频道「小说排行→男生频道」分类随之变为 玄幻奇幻/武侠修真…；电源先生 片库「电影片库→剧集片库」→ 国产剧/美剧…                                          |             |
| P0  | **hasExploreUrl 发现源过滤**                                                      | ✅ 已实现              | BookSourcePart.kt:18 `(exploreUrl is not null and trim(exploreUrl) <> 空串) hasExploreUrl` + DAO「发现」查询 `enabledExplore = 1 and hasExploreUrl = 1`。此前把 `ruleExplore.bookList` 也算作「有发现」→ 没有 exploreUrl 的源会出现在发现页。已改为**只认 exploreUrl**                                                                                                                                                                                                                                                                                                                                               |             |
| P0  | **BookSource.enabledExplore 源开关**                                            | ✅ 已实现              | BookSourceDao.kt:87 `where enabledExplore = 1`——源侧「禁用发现」开关。数据集 **119/484 源声明 enabledExplore:false**，此前被完全忽略（引擎默认 true）→ 这些源仍出现在发现页并被执行 explore 请求。现 hub.importSource 把 `enabledExplore` 合进 `state.exploreEnabled`，引擎 runList 再加一层 `rule.enabledExplore === false` 防线（搜索不受影响：Legado 只有 enabled / enabledExplore 两个开关）                                                                                                                                                                                                                                                            |             |
| P0  | **worker 池与 L1 沙箱 java API 面对齐**                                             | ✅ 已修复              | `scripts/dbg-ctx-ab.mjs` A/B 复现：点众阅读 无池 35677 字节 / 20 条，开池 **71 字节 / 0 条**。两层根因：①worker 的 java 绑定是手抄副本，`createSymmetricCrypto` 缺 `encrypt/decrypt`（hutool 返回 byte[]）+ 缺 randomUUID/HMacHex/HMacBase64/digestBase64Str/encodeURI/getWebViewUA 等 11 个 API（静默返回空串）→ 源 header JS 算出空密文；②`decryptStr` 对 **byte[]** 输入走 `String(Uint8Array)` → "18,52,…" → wrong final block length（Legado 标准写法 `decryptStr(java.hexDecodeToByteArray(data))`）。现 worker java 全量对齐 L1（toKeyBytes/decodeAutoCipher/digestAlgoName 移植进 WORKER_SRC），新增 2 个 worker 测试（字节数组解密 + API 面对齐断言），四种组合 A/B 全部 20 条 |             |
| P1  | **目录 LinkedHashSet 去重**                                                      | ✅ 已实现              | BookChapterList.kt:124-137 三步：①无 `-` 前缀先整体 reverse ②LinkedHashSet 去重（index 未赋值不参与判等，等价 title+url+isVolume）③reverseToc=false 再 reverse。两次 reverse 夹一次去重 → 无 `-` 保解析序且重复章保**后出现**那份（「最新章节预览块 + 完整目录」不再出现重复/乱序），带 `-` 反转成正序保先出现的。此前完全没去重（多匹配 / 目录重复的根源），新增 3 个测试                                                                                                                                                                                                                                                                                                                   |             |
| P0  | nextTocUrl / nextContentUrl **数组形态**                                         | ✅ 已实现              | 改用 `getStringList`（数组/多行/JSON 数组串均可）；1 个 URL → 链式追页，多个 → 并发抓取（对齐 BookChapterList/BookContent）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |             |
| P0  | URL 规则**规则链**形态（css@attr##正则##$1 + <js>）                                     | ✅ 已实现              | tocUrl 改为按规则链求值；纯 URL/模板走模板路径（对齐 BookInfo.kt: analyzeRule.getString(tocUrl, isUrl=true)）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |             |
| P0  | 防盗链媒体代理                                                                      | ✅ 已实现              | 服务端 `/api/proxy?u=&r=`（带 Referer+UA 拉流）；Web 漫画图失败自动重试代理、媒体带 headers 时直连代理                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |             |
| P0  | 相对链接按**当前页**绝对化                                                              | ✅ 已修复              | 分页/代理链接统一 `resolveUrl(当前页, raw)`（原先 toAbsolute 按 bookSourceUrl 解析到站点根）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |             |
| P0  | **单 token 规则 = 属性名**                                                         | ✅ 已实现              | Legado AnalyzeByJSoup.getResultLast：最后一个 @ 段（无 @ 即整条）非关键字时一律 `element.attr(rule)`——`chapterUrl:"href"` / `isVolume:"isv"` / `isVip:"@class"` 全靠它；此前只认白名单，任意属性名取不到（已修 + 单测）                                                                                                                                                                                                                                                                                                                                                                                                      |             |
| P1  | TocRule.chapterList 前导 `-`（倒序）/`+`                                           | ✅ 已实现              | BookChapterList.kt:53-60,124-133 剥前缀 + 反转；`+` 为虚拟前缀                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |             |
| P1  | TocRule.isVolume / isVip / isPay / updateTime                                | ✅ 已实现              | BookChapterList.kt:232-287，String.isTrue 语义；契约 UnifiedChapter 增 isVolume/isVip/isPay/tag；卷章节 content 直接返回空内容不发请求；Web 目录渲染为不可点分节标题 + VIP/付费角标 + 备注                                                                                                                                                                                                                                                                                                                                                                                                                               |             |
| P1  | 章节 url 缺失兜底                                                                  | ✅ 已实现              | BookChapterList.kt:262-276：卷 → `title+index`（占位不绝对化）、普通章 → 当前目录页 URL                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |             |
| P1  | TocRule.formatJs                                                             | ✅ 已实现              | BookChapterList.kt:139-157：逐章 eval，bindings index/gInt/title/chapter，返回值作为章节名                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |             |
| P1  | ContentRule.title                                                            | ✅ 已实现              | BookContent.kt:176-198：正文页取标题；命中 AppPattern.imgRegex 时前半为标题（图片后半事件暂未用）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |             |
| P1  | ContentRule.subContent                                                       | ✅ 已实现              | BookContent.kt:128-165：值为 http 先抓取；在线文本追加正文，音频/视频作为歌词/弹幕（契约 UnifiedContent.subContent）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |             |
| P1  | ruleReview（段评）                                                               | ⏸ 暂缓（按用户要求滞后）      | 字段未声明未消费                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |             |
| P0  | **ElementsSingle 含元素自身**                                                     | ✅ 已修复              | jsoup 的 getElementsByClass/getElementsByTag/Collector/select **都从 root 自身开始遍历**，linkedom 只搜后代 → `tag.a@href` 作用在 `<a>` 行上恒为空（超高频写法），新笔趣阁等搜索 bookUrl 直接落站点根。已按 jsoup 语义补 self（含 class/tag/id/默认选择器）                                                                                                                                                                                                                                                                                                                                                                              |             |
| P0  | **规则前导 `@` 先剥离**                                                             | ✅ 已修复              | Legado RuleAnalyzer.trim()：`@href` 应取元素自身属性；此前按 `@` 切分会先产生空下降段 → 落到 children 兜底，取到**子节点**属性（错值）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |             |
| P0  | **空属性不得绝对化成站点根**                                                             | ✅ 已修复              | Legado getStringList(isUrl) 过滤空项 → 空串；我们 resolveUrl 对空串会返回基址 → 空 href 变站点根、详情抓首页 0 章。新增 `absolutize()`（空值不绝对化）+ 列表项 bookUrl 为空回落当前页 URL（BookList.kt:281-284）                                                                                                                                                                                                                                                                                                                                                                                                                    |             |
| P0  | **`toAbsolute` 跟随当前页**                                                       | ✅ 已修复              | 此前闭包捕获初始 bookSourceUrl，`env.baseUrl = resp.url` 后仍按源根解析（Legado 用 redirectUrl）。改读 `envRef.baseUrl`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |             |
| P0  | **URL 模板 `{{baseUrl}}` 绑定缺失**                                                | ✅ 已修复              | interpUrl 求值 bindings 只有 key/page/source → `tocUrl:"{{baseUrl}}"` 解析成空串（请求空 URL）。按 AnalyzeUrl.kt:377-394 补 baseUrl/book                                                                                                                                                                                                                                                                                                                                                                                                                                                         |             |
| P0  | **旧版扁平格式源迁移未接线**                                                             | ✅ 已修复              | migrateLegacySource/LEGACY_FIELD_MAP 此前无调用点（死代码）→ 旧格式源 ruleToc/ruleContent 全空。现 compileBookSource 内先迁移再判定（isLegacyFlatSource 用 v1 独有键判定）                                                                                                                                                                                                                                                                                                                                                                                                                                        |             |
| P1  | TocRule.preUpdateJs                                                          | ✅ 已实现              | WebBook.kt:281-293：无 content 上下文执行、失败仅记日志、同一请求上下文只跑一次；`book`/`source` 为活对象（entityStub set 陷阱写回）→ 可改写 bookUrl（爱丽丝书屋换域名）；java.refreshTocUrl/reGetBook 空实现（我们每次 detail 都是新鲜抓取，等价已完成刷新）                                                                                                                                                                                                                                                                                                                                                                                             |             |
| P1  | ContentRule.imageStyle                                                       | ✅ 已实现              | ReadBook.kt:491-496：忽略大小写归一 FULL/SINGLE/TEXT/DEFAULT，图片类源缺省 FULL；Web 漫画区支持 SINGLE（单图逐屏滚动吸附）与 TEXT（[图] 占位不加载）                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |             |
| P1  | JS bindings：source / title / chapter / nextChapterUrl / fromBookInfo         | ✅ 已实现              | AnalyzeRule.kt:895-910 全集对照；`title` 依赖章节 payload 带 title（已补）；nextChapterUrl 暂缺（content 阶段拿不到目录上下文）                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |             |
| P1  | ContentRule.imageDecode / coverDecodeJs                                      | ✅ 已实现              | ImageUtils.kt:21-40：JS 以 `result`(ByteArray)+`src` 为入参、返回 ByteArray。链路：引擎 `decodeImage`（RuleEngine 可选方法）→ hub.decodeImage → 服务端 `/api/proxy?u=&sid=&cover=1` 解密后按**魔数**纠正 content-type；契约 `UnifiedContent.imageDecode` / `UnifiedDetail.coverDecode` 供前端决定走代理；java.createSymmetricCrypto（AES/CBC/NoPadding+PKCS7，node:crypto）已具备。单测覆盖 AES(NoPadding/PKCS7)/恒等/异常回落                                                                                                                                                                                                              |             |
| P1  | 源级 Cookie jar（响应 Set-Cookie 回收 + CookieStore API）                            | ✅ 已实现              | 对齐 okhttp CookieJar：net 层用 `getSetCookie()` 保留多条 Set-Cookie（forEach 会逗号合并，Expires 里也有逗号），引擎 `harvestCookies` 逐条入源存储（Max-Age=0 视为删除）；`cookie` 全局桩补齐 CookieManagerInterface 的 URL 形态 API（getCookie/setCookie/replaceCookie/removeCookie/getKey/cookieToMap/mapToCookie）+ `java.getCookie(tag, key?)` 只读                                                                                                                                                                                                                                                                           |             |
| P1  | **WebView 依赖字段的分层替代（webView / webJs / sourceRegex）**                         | ✅ 已实现（L1+L2），L3 预留 | 实现：`packages/core/src/net/render.ts`（L1 同步 dump-dom）+ `apps/server/src/renderer.ts`（分层：远端服务 / 桌面桥 / 无头 Chromium / 静态）。`java.webView / startBrowserAwait / startBrowser / webViewGetSource` 全通；URL 尾巴 `,{"webView":true}` / `,{"webJs":"…"}` 驱动渲染（对齐 AnalyzeUrl.kt:265/464）。实测：SPA 页静态 398 字节 → 渲染后 58724 字节（2s）。坑已固化：`--headless=new` dump-dom 恒空、hash SPA + `--virtual-time-budget` 返空、stderr=ignore 会让 Chromium 提前退出                                                                                                                                                          |             |
| P2  | `webJs` 注入取返回值 / `sourceRegex` 真·子资源拦截                                       | ⏳ 预留 L3            | 需 CDP（`playwright-core`/`puppeteer-core`）——`apps/server/src/renderer.ts` 的 L3 分支已接线（装了即启用）；dump-dom 层降级为「渲染后在 DOM 里正则找 URL」                                                                                                                                                                                                                                                                                                                                                                                                                                                     |             |
| N/A | `callBackJs` / `payAction`                                                   | 仅桌面端 + 人工          | 需真实交互（验证码回调、支付页操作）：桌面端 L4 WebViewProvider 桥 + 人工介入，服务端不可替代                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |             |
| P0  | **loginCheckJs 响应拦截器**                                                       | ✅ 已实现              | WebBook.kt:75/149/227/327/454 —— search / explore / bookInfo / toc / content **五处请求出口**都跑；`result` 绑定 = StrResponse（url()/body()/code()/headers()）。实测：点众阅读搜索 **0 → 20 条**（脚本解密响应生效）；24 个声明该字段的源 A/B 无回归                                                                                                                                                                                                                                                                                                                                                                         |             |
| P0  | **StrResponse 兼容对象 + Packages 桥**                                            | ✅ 已实现              | `makeStrResponse` 带 url()/body()/code()/message()/headers()/isSuccessful()/errorBody()/toString()，url·body 兼作可字符串化值；`Packages.io.legado.app.help.http.StrResponse(url, body)` 构造器（源重建响应的高频写法）                                                                                                                                                                                                                                                                                                                                                                                   |             |
| P0  | **Rhino 顶层声明提升（this.foo()）**                                                 | ✅ 已实现              | Rhino 里顶层 `function foo(){}` / `var foo = …` 是**全局对象属性**，源脚本大量写 `this.foo()`（独阅读网 `this.auto_reg()` / `this.Login()` / `this.decrypt()`）。直接 eval 下声明只落在 eval 作用域 → 曾在 `this.auto_reg is not a function` 处失败。现按声明类型分前后挂到 globalThis（函数声明前置、var 语句后置、只改写初始值为函数的 var），并保证不跨调用泄漏                                                                                                                                                                                                                                                                                                    |             |
| P0  | **java 摘要 / 密钥 API**                                                         | ✅ 已实现              | JsEncodeUtils.kt:45-500：补 `digestHex(data, algorithm)` / `digestBase64Str` / `HMacHex` / `HMacBase64`；`createSymmetricCrypto` 的 **key/iv 支持 ByteArray**（Uint8Array/number[]，此前只吃字符串 → `String(bytes)` 拼成 "12,34,…" 46 字符直接炸）；`decryptStr` 按 hutool `SecureUtil.decode`（全 hex 走 hex，否则 base64）                                                                                                                                                                                                                                                                                   |             |
| P1  | 源登录（loginUrl 三种形态 + 登录信息）                                                    | ✅ 已实现              | `BaseSource.login()` / `getLoginJs()`：形态识别（纯 URL 52 / 源阅 JSON 配置 1 / 可服务端执行 JS 21 / 依赖 WebView 16）——**服务端可直接跑纯 HTTP 登录脚本**，其余明确返回 needBrowser；`source.getLoginInfoMap()` 打通「登录信息（账号/密码）」存读（`/api/sources/:id/login-info` 持久化 data/login-info.json）；端点 `GET/POST /api/sources/:id/login`，Web 编辑器「登录 / 登录信息」按钮服务端优先、需浏览器时转桌面桥                                                                                                                                                                                                                                                     |             |
| P1  | 图片二次解密 imageDecode / coverDecodeJs                                           | ✅ 已实现              | 见上轮；本轮顺带修正 `java.startBrowserAwait` 返回 **StrResponse**（Legado JsExtensions.kt:364-391，此前返回裸字符串 → loginCheckJs 的重写语义接不上）                                                                                                                                                                                                                                                                                                                                                                                                                                                         |             |
| P2  | TocRule.isVolume / isVip / isPay / updateTime                                | ⏳ 待做               | 卷/付费/更新时间元数据展示                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |             |
| P2  | BookSource.mainJs / eventListener / ruleBookUrlPattern                       | ⏳ 待做               | 源级脚本与 URL 规则                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |             |
| N/A | Android 文件/配置类 API（downloadFile/cacheFile/getReadBookConfig/get7z* 等）        | 不实现                | 服务端不适用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |             |

## 5. 工作方式（本矩阵的用途）

**现状**：字段「声明 + 迁移」对照 Legado 源码构建（field-map 逐条映射），但**管线消费**长期问题驱动 → `nextTocUrl/nextContentUrl` 这类「迁移齐全、执行缺失」的缺口只能等源暴露。

**改进（已落地）**：

1. 每次动手前跑 `node scripts/gen-capability-matrix.mjs` 看清单，按 P0→P2 补「管线消费」列；
2. 每个缺口配单元测试——分页两形态见 `packages/engine-legado/src/__tests__/pagination.test.ts`（4 例：数组/链式/规则链 tocUrl/正文数组）；
3. 真实源验证：速读谷（链式，1803 章 / 112 段）、代理端点（20867 bytes image/jpeg）。

### 已知问题（本矩阵的诚实说明）

- ✅ **worker 池「JS 构造请求」缺陷已修（上轮第一优先）**：根因是 worker 内 java 绑定与 L1 手抄副本漂移（`createSymmetricCrypto` 缺 encrypt/decrypt、`decryptStr` 不吃 byte[]、11 个 API 缺失）。已全量对齐并加「API 面对齐」测试兜底——**今后改 java 桩必须同时改 `core/selector/js.ts` 与 `sandbox/worker-pool.ts` 两处**（测试会兜底）。
- 独阅读网 `loginUrl` 现状：`this.auto_reg()` 等提升已生效、AES key 派生已修好（`hexDecodeToByteArray(digestHex(secret,"SHA-256"))` → 32 字节），但站点响应仍无法解密（`wrong final block length`，疑似 `java.ajax` 取回的注册响应不是预期密文）—— 需按站点真实接口参数继续核对。
- **下一批候选（已按数据集覆盖度筛选，避免做无人使用的功能）**：
  | 候选                                                              | 数据集覆盖                          | 结论                                                                                                      |
  | --------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------- |
  | `BookSource.mainJs`（JS 源：整源脚本实现）                                | **0/484**（另 jsSource 0）        | ⏸ 按需（真要用再按 `model/jsSource/JsSourceConfig.kt` 整包迁移，属「新引擎」而非补字段）                                         |
  | `BookSource.exploreScreen`（新版发现页配置）                             | **0/484**                      | ⏸ 按需                                                                                                    |
  | `BookSource.ruleReview`（段评）                                     | **0/484**                      | ⏸ 保持滞后                                                                                                  |
  | `TocRule/ContentRule/SearchRule…jsonDeserializer`               | —                              | ❌ **不是规则字段**：Legado 内部 Gson `registerTypeAdapter` 样板（`GsonExtensions.kt:44-45`），服务端不需要对应实现（此前列为「缺口」是误报） |
  | `BookSource.eventListener`（4/484 为 true）/ `customButton`（4/484） | 4/484                          | N/A：依赖 Android WebView 事件回调/自定义 UI（与 `callBackJs` 同族）；桌面端接入 renderer 后再评估                               |
  | `ExploreKind.type = button/toggle/select/text` 的**控件渲染**        | 7 源带 type（select 4 / button 3） | ✅ 引擎已全量支持（含 infoMap）；Web 已渲染 select/toggle/text/button 控件                                               |
  | 下一批建议（按对「web/PC 全功能迁移」的价值）                                      | —                              | ①`jsLib`/`mainJs` 的作用域差异复核（源级脚本生效域）②`ExploreShowActivity` 的「发现结果页」独立路由（当前复用发现页）③`ruleReview` 段评（需先有数据源） |
- 「迁移映射」列已生效：`compileBookSource` 现在会先判断 `isLegacyFlatSource`（v1 独有键）再走 `migrateLegacySource`（对齐 Legado ImportOldData.kt）。  
  ⚠️ 注意 `toNewRule` 的 `#`→`##` 是 Legado 自身语义（旧语法单 `#` 是替换分隔符），v1 源里的 CSS id 选择器 `#list` 会被转义——这是上游既定行为，不建议“优化”。
- 「详情 0 章」诊断（`scripts/diagnose-zero-chapter.mjs`，44 源均匀抽样）：详情可用 **19/44**；失败分布为 搜索侧 13（HTTP 401/403/404、响应空、规则未匹配、搜索阶段 RULE_PARSE）、网络 5、detail RULE_PARSE 4、toc 类 3。  
  → 结论：**搜索侧失败率(30%)高于详情侧**，`ElementsSingle 含自身` 这个 P0 修复正是搜索 bookUrl 取不到的主因之一。
- 「管线消费」列是正则启发式（按字段名在 engine.ts 里出现判断），可能误报；以单元测试为准（`__tests__/toc-metadata.test.ts` 覆盖本轮 P1 全部字段）。
