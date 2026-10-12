# 第四十六批（同日追加）：`#411` 18AV 登录页正确渲染 + `D11=C` 闸页静默过闸（真源出卡片）

> 用户拍板：**① D11 选 C**（闸页静默过闸优先，失败回落「打开登录窗口」）② **做 #411**（18AV 登录页正确渲染）③ 重打 portable.exe。

## `#411`（`07681f5` / `0167c4f` / `44fc800`）

**根因**（上一批第四十五批已核）：18AV `loginUi` 是 `@js:` 模板串，第一个字段名就是
`"ArtPlayer V${java.importScript('https://unpkg.com/artplayer/dist/artplayer.js').match(/artplayer.js.*v(.+)/i)[1]}"`，
而本仓 java 桩 `importScript/cacheFile/readTxtFile/deleteFile` 四 key 零命中 ⇒ Proxy 兜底返回**函数**
⇒ `.match` 不存在 ⇒ TypeError ⇒ 整段求值失败、字段数组空 ⇒ 对话框静默退化。

**修复**
- 新增 `selector/js-file.ts`（判据唯一实现，L1 与 worker 宿主共用）：键算法 `md5Encode16(url)`、
  命中即不下载、空内容不写缓存、`importScript` 空即抛（对齐上游 `NoStackTraceException`）；
- L1 `makeScriptFileApi` 接同步 HTTP（`syncHttpSpec` = 与 `java.ajax` 同一出口）；
- worker 侧 `rpc('importScript'|'cacheFile'|...)` → 宿主 `hostRpc` 递归复用 `http` 分支
  （源级默认头 / Cookie / 超时 / 调试留痕全一致），文件层落 `javaScope.cache`（与 L1 同一份存储）；
- `HTTP_API_RE` 纳入 `importScript/cacheFile` ⇒ 含它们的脚本拿到「同步 HTTP 超时 + 5s」分级超时，
  不被 10s 池超时先 kill（表现 `JS_TIMEOUT`）；
- `parseLoginUiText` 改用 `parseJsonLoose`（GSON 宽松口径）：18AV 行文本含 `"layout_wrapBefore": flase`
  （作者笔误=裸标识符，JS eval 必抛 ReferenceError）与 `chars` 单引号 —— 旧的 `new Function` 兜底把
  整段打成 `[]`（App 里 GSON 能解析，故作者侧正常）；
- 两引擎（legado / rss）`resolveLoginFields` 求值失败/空产出 → **原因进结果 message**
  （`｜登录界面（loginUi）脚本求值失败：<原因>`，warnOnce 留痕），且**不**把 UI 失败升级成硬失败。

**回归锁**：`java-file-411.test.ts` 6/6（文本 / 空即抛 / 命中不重下 / deleteFile / L1↔worker 共存储 /
空内容错误可传回）· `login-flow.test.ts`（GSON 宽松解析 18AV 形态）· `login.test.ts` ⑮ · `engine-rss/login.test.ts`。

**真源复验**（`tmp/src-18AV.json`，worker 池 + L1 两条路径）：`login → action:'form'`、**fields=16**
（text/button/toggle/select 齐全）、第 3 行 `ArtPlayer V5.4.0`。

## `D11=C`（`5c5ce51` / `be8ef2c` / `c50054c`）

用户实测：18AV 分类下无内容卡片（`SELECTOR_MISS@parse`）。真因是站点首访回**闸页**（不是选择器错）：

```
GET /zh/chinese_list/all/ → 200 但正文 = 1814 字节「年满18岁声明」页
  <input id='fwin_dialog_submit' onclick='window.location="https://…/chinese_IamOverEighteenYearsOld/19/index.html"'>
过闸（GET 目标 URL）→ Set-Cookie: YES_Eighteen=IamOverEighteenYearsOld
带该 Cookie 重放原 URL → 200 / 44761 字节真列表
```

**B 半（静默过闸）**
- 新增 `net/gate-pass.ts`（判据唯一实现）：`planAgeGatePass`（识别 + 取目标 URL —— 属性引号嵌套要
  **成对匹配**，`[^"']*` 会截在 `window.location=` 处）· `isAgeGatePage` · `sessionCookieOverride/applySessionCookie`；
- 三个 HTTP 出口接过闸（同判据、同序「过闸目标 → 重算请求头 → 重放」）：L1 `syncHttp`、
  worker `hostRpc('http')`、引擎出口 `createHttpClient.request`（`maybePassAgeGate`）；
  只在 GET 触发、只过一层；「重放仍为空 / 仍是闸页」都算失败（不把闸页当成功结果）；成败都 warnOnce；
- ★ **前置条件**：源 `header` 规则常写 `'Cookie': source.getLoginHeader()`（本次会话里是**空串**）
  ⇒ 空值头遮蔽源 CookieStore 的真会话 ⇒ 「过了闸也发不出去」。空串对 Cookie 只能是「未填写」，
  让位给 CookieStore（L1 `baseHeaders` 与 `hostRpc` 共用 `applySessionCookie`）；
- ★ **踩坑**：`gate-pass` 会被 **L1 eval 内**的调用链调用，而 L1 eval 期间把 `globalThis.URL` 换成
  Rhino shim（`function(u){return new URL(String(u))}`）⇒ `new URL(raw, base)` 自递归抛 RangeError、
  被 try 吞掉 ⇒ 闸页识别在 worker 正常、在 L1 **永远不触发**。修：模块加载期捕获 `RealURL`。

**第二半（类级判据错，`be8ef2c`）**：过闸修好后列表仍 0 条。`ruleArticles` 返回 24 个本仓
org.jsoup 仿真的**元素描述符**（`{outerHTML,…}`，无 nodeType）⇒ 旧 `isJsonValue()` 判成「JSON 对象」
⇒ `setContent(item)` 走 JSONPath 分支 ⇒ 逐条 `ruleTitle='.con a@text'` **恒空** ⇒ 24 条全被丢。
修：新增 `isElementDescriptor`（从严：非 DOM 节点 + `outerHTML` 非空）并在 `isJsonValue` 排除、
`asNodes` 还原成真 DOM 节点。

**A 半（失败回落）**：`emptyHintOf` 用 `isAgeGatePage` 识别闸页 ⇒
「站点返回『年满18岁声明』闸页（自动过闸未成功）⇒ 点该源『登录』打开登录窗口人工过闸后刷新」。

**真源复验**：`[gate] 已静默过闸 … 重放成功`、分类列表 **24 条出卡片**（worker 池 + 真 HTTP）。
回归锁 `age-gate.test.ts` 4/4 + `element-descriptor-node.test.ts` 3/3。

## 基线

core **688/688**（681 → 688）· engine-legado 236 · engine-rss 101 · web 439 · facade 75 ·
tsc 全仓 Done。server 118/120（`login-window` 需真开 Chromium 的环境例，非本批引入）。

## 构建

bundle 已重打（补丁 **3/3**，18.3MB）· **portable.exe 已重打**（`release/YueDu-portable.exe` 81.3MB，
包内 `app.asar.unpacked/server-bundle.mjs` 已 grep 验证含 `planAgeGatePass`/`isElementDescriptor`/
`importScriptEnsure`/`applySessionCookie`）⇒ **改 core ⇒ 需重启 3000**。

## 提交

`07681f5`(#411 core 文件 API) · `0167c4f`(#411 legado 可见性) · `44fc800`(#411 rss 可见性) ·
`5c5ce51`(D11 静默过闸) · `be8ef2c`(元素描述符判据) · `c50054c`(闸页 hint)。

## 挂账

- `#405③` 咚漫 genre 页（站点侧 / 需 WebView）维持挂账；
- 18AV 详情/播放/正文链路未在本批复验（下一批做 `#412` 起可顺带）。
