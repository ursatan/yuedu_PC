# 引擎侧未解决清单（2026-10-24，r2 全量基线后）

> 口径：737 源 · **全链路通 395（54%）** · 未通 342。
> 「引擎侧」＝**引擎无法完成源要求的动作**（缺 API / 缺语义 / 求值环境不对）；
> 网络、站点改版、源规则写错**不计入**引擎欠账，但列在第 3 节以免看着像漏掉。
> 判定方法：先看 `detail.input` 的真实异常原文，再去 `F:\legado` 找对应实现 —— **以上游为基准**。

## 1. 已结案（当日）

| # | 问题 | 结果 | 上游依据 |
|---|---|---|---|
| `#595` | `NULL_DEREF` 61 源（`getLoginInfoMap` 未定义） | **61 → 2** | `SharedJsScope` + `ScriptBindings.chainTo` 的 isolate 语义 |
| `#597` | `result.toArray()` 不是函数 | ✅ | 上游是真 `java.util.ArrayList` |
| `#598` | 顶层 `return`（`Illegal return statement`） | ✅ | Rhino 把规则当函数体编译 |
| `#600` | RSS 源变量恒空（`JSON.parse('')`） | ✅ | `BaseSource.getVariable()` + `loginUrl` 的 `put($$$)` |
| `#601` | `this.getHeaderMap is not a function` | ✅ | 与 `#595` 同一真因（内置名 `Map` 被源库顶掉） |
| `#602` | **内置名清单漂移**（worker 手写 28 / 宿主 68，漏 `Proxy`） | ✅ 4 源 | 无需上游（本仓实现缺陷） |
| `#603` | `MessageDigest` 只有 `digest()`，缺 `update/reset/clone` 等 | ✅ 2 源 | 上游是真 Java 类，整组方法都在 |

## 2. 未解决 · **引擎侧**（按影响面 × 语料频次）

### `#604` `java.*` 缺 41 个 API（其中 7 个有语料使用）

上游基准 = `JsExtensions.kt`(77) + `JsEncodeUtils.kt`(28) 去重 **104 个**；本仓实现 **74 个**。
缺口按语料出现次数排序（前 7 个）：

| 频次 | API | 语义 | 移植要点 |
|---|---|---|---|
| 28 | `openUrl` | 用**系统浏览器**打开 URL | web 端无系统浏览器 ⇒ 映射为「前端打开新标签」；**不能**伪装成成功 |
| 22 | `getVerificationCode` | 验证码识别（OCR） | 上游依赖 Android OCR；本仓无等价能力 ⇒ 显式 unsupported |
| 6 | `downloadFile` | 下载到本地文件 | 可映射到 `cacheFile` 语义（同名实现） |
| 4 | `openVideoPlayer` | 调起播放器 | 前端播放入口（已有 player store） |
| 4 | `toURL` | 字符串转 `java.net.URL` | 类桥（配合 `#605`） |
| 4 | `webViewGetOverrideUrl` | 取 WebView 的重定向 URL | 依赖渲染层 |
| 2 | `ajaxTestAll` | 并发探测可用线路 | 有 `ajaxAll` 基础，只是「测速挑最快」 |

其余 34 个语料频次为 0（zip/rar/7z、字体、阅读配置、`singleFlight`、`lock`…），按需再补。

### `#605` Java **类方法**缺口（不是 `java.xxx()`，而是 `Packages.java.X(...)` 的实例方法）

实例：🍅番茄漫画(APP) 报 `.openConnection is not a function`
（`new Packages.java.net.URL(u).openConnection()` 拿 `HttpURLConnection` 再 `.getInputStream()`）。
上游是真 Java 类，整条链都在；本仓 `Packages.java.net.URL` 只是空桩 ⇒ 方法缺失。
**建议**：不要逐个猜，改为「扫语料用到的 `Packages.*` 类 → 与 `java-bridge` 已实现类对表 → 批量补」。

### `#606` `java.importScript` 拉远端 js 失败

实例：`🎨MYCOMIC` `https://qyyuapi.com/sy/js/MYCOMIC/ruleSearch.js 内容获取失败或者为空`；
`🎨包子漫画` 同类（`loginUrl.js`）。上游用 okHttp + `ACache` 按 md5 缓存；
本仓走 `importScript` 分支（同 `hostRpc('http')`）。**待查**：URL 中文/编码、UA/Referer、是否要 `encodeURI`。

### `#607` jsLib 未就绪即用（`data is not defined`）

实例：`🎨包子漫画` `home`。上游顺序是「`getShareScope()`（求值 jsLib）→ 拼 bindings → 求值规则」，
本仓 `prepare()` 里 `primeJsLib` 之后仍可能出现「规则先跑、依赖没到」。**待查**：`primeJsLib` 与首段求值的时序。

### `#599` `document.createElement`（话本小说，1 源）

**有意不实现**：上游 Rhino 规则环境**根本没有 `document`**（全仓 grep 零注入，只有 WebView 载荷里引用）；
本仓的只读白名单（`title/body/querySelector…`）来自已 parse 的 jsoup 树，造不出可插入节点。
给假实现只会让「本该在 WebView 跑的 UI 代码」在服务端假成功 ⇒ 保持不扩。

## 3. 未解决 · **非引擎侧**（不计入引擎欠账）

| 类别 | 源数 | 说明 |
|---|---|---|
| 网络·超时 | 91 | 跑批期本机 DNS 抖动（实测 `qyyuapi.com` 单请求 6s、中途整段 `DNS 暂时不可用`） |
| 网络·其它（DNS/证书/连接重置） | 53 | 同上，含站点证书过期 |
| 解析 0 条 / 空 | 141 | **最大一块**，混合了「站点改版」「规则不匹配」「渲染层未执行」。要抽样 20 个逐个看 `detail` 才能分类，**不能一概算引擎** |
| 响应 HTML 当 JSON / 空 body | 4 | 站点返回错误页（多为风控/维护页） |

## 4. 下一批建议顺序（按「一处修复带多个源」）

1. **`#606` importScript 拉取** —— 若只是编码/头的问题，一处修好可带 MYCOMIC/包子等 qyyuapi 系；
2. **`#604` 的 `openUrl` + `downloadFile` + `ajaxTestAll`**（28+6+2 次，且都有现成落点）；
3. **`#605` 类桥批量补** —— 先做「语料类名 × 已实现类」对表，再按频次补；
4. **解析 0 条 141** —— 先抽样分类（站点/规则/渲染），否则会白修。

## 5. 方法论（本轮确立，已写入项目约定）

引擎侧问题固定顺序：**① 去 `F:\legado` 找对应实现 → ② 搞清上游为什么这么写 → ③ 按上游语义移植（注释里写上游文件:行号）**。
反例代价：`#595` 靠手写兜底试错绕了两轮，查到 `SharedJsScope`/`chainTo` 后一次定位。
基准也要**取全**：只看 `JsExtensions.kt` 会把本仓已对齐的 `JsEncodeUtils` 编码函数误判成「自有扩展」。
