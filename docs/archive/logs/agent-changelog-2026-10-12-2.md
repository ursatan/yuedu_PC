# Agent Changelog · 2026-10-12（第二册：第四十一~四十三批 · #406 内核修复 / #409 okhttp Headers）

> 同日多批按 -2 续册（口径见 backlog.md §0.2）；第一册 = 第三十九批(#408) 与 第四十批。

## 第四十一批（同日追加）：`#406` **内核修复** —— 规则桥 JSON 列表跨 worker 边界丢形状（`67626b0`）

### 为什么上一轮的源侧改法没生效（两次误判的纠正）
1. 第一次：用户改的 `chapterList` **结尾是 `cache.delete('kkmh');`** ⇒ `<js>` 的返回值 = `true`
   ⇒ `java.getElements` 得到 1 个布尔元素 ⇒ `$.title` 全空 ⇒ 0 章。（补 `result;` 后 core 探针 = 176 ✅）
2. 第二次（补了 `result;` 仍 0 章）：**不是源的问题**。用 legado 引擎 + 真 HTTP 同一份源文件对照：
   - **L1（无 worker 池）→ chapters = 176** ✅
   - **真 worker 池（生产路径）→ chapters = 0** ❌
   `YUEDU_DEBUG_DETAIL=1` 显示 worker 侧 `[toc] els=1`（L1 为 `els=176`），且那 1 个元素是
   「第一个对象的 JSON 字符串」⇒ 定位到**跨 postMessage 那一步**。

### 真因
`makeRuleBridge` 的 `op='elements'` **一律**把元素 `describeRuleNode` 成
`{outerHTML: JSON.stringify(x), …}`。对 Json 段的 JSON 对象列表是错的，两重后果：
- ① 字段被塞进 `outerHTML` 的 JSON 串 ⇒ 两侧都取不到 `title`；
- ② 描述符元素带**可枚举函数**（worker `mkList` 挂的 `html/text/attr/select…`）⇒ `structuredClone`
  失败 ⇒ `__yueduSendable` 退化为 `String(v)`（元素 `toString` = outerHTML，逗号 join）
  ⇒ 宿主 `getElements` **只拿到 1 个字符串** ⇒ `chapterName` 全空 ⇒ 目录 0 章。

### 修法（对齐 L1，两侧逐字等价）
- `rule-bridge.ts`：`op='elements'` 判定「元素全非 DOM 节点（无 `outerHTML`）」⇒ 回
  `{kind:'values', list}`（**纯值下发**）。
- `worker-pool.ts`：`getElements` 收到 `kind:'values'` ⇒ 原样给回 JSON 数组，
  方法用 `__yueduAttachJsonMap` 挂（非枚举 ⇒ 可克隆），与 `java.getElement` 纯值分支同路。
- `js.ts`：新增类型 `RuleBridgeValueList`。
- ⚠️ 编辑 `worker-pool.ts` 时又踩「模板串内 `${`」：注释里写 `$.…[*]` 直接被当插值 ⇒ esbuild
  `Expected ";" but found "$"`。**worker-pool 的注释里禁止出现 `${` 与反引号**。

### 回归锁
`java-rule-bridge.test.ts` 新增 `#406` 用例：断言**跨回宿主的那个值**仍是数组、条数与字段都对，
并加 L1/worker 同形对偶。**旧锁 `#108` 只验了 worker 内部 `.size()`**，恰好漏掉「返回值形状」这一步
—— 这就是它能一直绿着的原因（新锁的注释里写明了这一点）。

### 验证
core **667/667**（新锁 14/14）· `pnpm -r typecheck` 0 · engine-rss 100 · web 439 ·
server 118/120（2 例环境/抖动：`login-window` 需真开 Chromium 调试端口（单跑必过）、
`#208 同步` flaky（复跑过）—— 已各自单独复跑确认与本次改动无关）。
bundle 已重打（补丁 **3/3**，含 `kind === 'values'` 新分支）⇒ **需重启 3000**。

### 快看漫画：用户侧还需保证（源侧）
`ruleToc.chapterList` 必须**以 `result;` 结尾**（`cache.delete` 不能放末尾）：

```js
<js>
java.setContent(cache.get('kkmh'));
result = java.getElements('$.data[0].comicList[*]');
cache.delete('kkmh');
result;
</js>
```

## 第四十二批（同日追加）：`#406` 正文「只有 2 张图」= **源侧懒加载**（内核无罪）

- **先排除内核**（同款 L1 vs worker 对照）：两条路径**都是 2 张** ⇒ 与上一批修的 `kind:'values'` 无关
  （`ruleContent` 的 `<js>` 返回的是**字符串**，本来就可克隆）。
- **站点取证**（`m.kuaikanmanhua.com/mobile/comics/<id>/`）：静态 HTML 里只有 **2 个** `<img data-src>`
  （懒加载占位），而**整章图片表内嵌在页面 JS 里**：
  `images:[p,q,"https://hs1-p1.v3mh.com/image/c…webp-c.w750?sign=…", …]`（`\u002F` 转义、部分 `&amp;`）
  ⇒ 与 `#407`（boodo）同类「真图不在静态 DOM 里」，但这里**页面内自带整表**，无需额外 API/WebView。
- **候选改法实测**（正则抓 `images:[…]` → 去重 → 拼 `,{headers}` 尾巴）：
  序章 21 · 第1话 **167** · 第2话 157 · 第4话 145 · 第5话(下) 110 · 特典 18 张。
  而 `#12/#20/#30/#40/#60/#100/#150` 恒 **1 张** —— 这些章 `is_pay_comic:c`/`locked:c`
  （`locked_code:10103`），**站点侧本就只给 1 张**（付费锁），不是规则缺陷。
- 结论：**源侧**问题；改法文本已交用户自行应用（按用户要求**未代改源文件**）。

### 追加：改后正文变 **0 张** —— 是**我给的文本被转义吃掉**，不是规则思路错
- 落盘实况（读源文件确认）：`h.match(/images:\s*$$([\s\S]*?)$$/)` —— 我给的 `\[` / `\]`
  被粘贴链路吃成了 **`$$`**（PowerShell 替换语义的典型痕迹）⇒ 正则永不匹配 ⇒ `out` 空 ⇒ 正文为空。
  引擎实测**复现** `[0, 0, 0]`。
- **改法（避开中括号转义）**：用 `indexOf('[')` / `indexOf(']')` 定位内嵌数组，
  正则里**不再出现 `\[` `\]`**。同一引擎实测：**157 / 145 / 167 张** ✅
- ★ 教训（写进给用户的规则时同样适用）：**规则文本要避开容易被粘贴链路吃掉的转义**；
  能用 `indexOf` 表达的边界就不要写成正则转义。

## 第四十三批（同日追加）：`#409` 内核修复 —— `StrResponse.headers()` 缺 okhttp 方法面

### 症状 → 真因（真源逐步取证，非推断）
用户真机：18AV 分类下**无内容卡片**，报 `SELECTOR_MISS@parse`（ruleArticles 整段跑出 0 条）。
引擎内复现（真 worker 池 + 真 HTTP）逐步执行源自己的 `rrcheck()`：

| 步骤 | 结果 |
|---|---|
| data-URI 分类 URL → hex → `java.hexDecodeToString` | `/zh/chinese_list/all/1.html` ✅（`#408(a)` 生效） |
| `surl()` + `java.ajax(full)` | **1814 字节「年满18岁声明」闸页**（`#fwin_dialog_submit` 的 onclick 带目标 URL） |
| `java.connect(url19).headers().values('Set-Cookie')` | **`TypeError: ....values is not a function`** ❌ |

⇒ rrcheck 崩 ⇒ 列表 0 条。根因是**类级**的：Legado 的 `java.ajax/connect/get/post/head` 返回
`StrResponse`，`headers()` 是 **okhttp `Headers`**（get/names/values/size/toMultimap）；
本仓只在「规则桥的 StrResponse 工厂」实现了该视图，**同步 HTTP 出口
（L1 `syncHttp` / worker `strResponse`）给的是普通对象**。语料面：3 处 / 2 源。

### 改法（唯一实现 + 两侧同面）
- 新增 `core/src/selector/ok-headers.ts`：`OK_HEADERS_SOURCE`（源码串，L1 与 worker 共用一份，
  同 `URL_PREP_SOURCE` / `JSON_MAP_METHODS_SOURCE` 先例）+ 宿主 `okHeaders()`。
- L1 `syncHttp` 用它；`StrResponse` 工厂里那份**第二实现**删除、改复用（顺带消除漂移）。
- worker `WORKER_SRC` 注入，`strResponse.headers()` 用它。
- 兼容面：视图**平铺小写键**（`headers()['content-type']` 旧写法照旧可用）、
  `toMultimap()` 保持既有口径 ⇒ 零回归。
- ⚠️ 又踩模板串陷阱：`WORKER_SRC` 注释里写了反引号 ⇒ `TS1127 Invalid character`（**第五次**）。
  worker-pool 注释：**禁反引号 + 禁美元花括号**。

### 回归锁
`ok-headers-409.test.ts` **3/3**：纯函数 + **L1** `java.connect(...).headers().values(...)` + **worker** 同句
（计数池断言真进 worker）。只测纯函数会漏掉「出口没接上」这个真断点。

### 18AV 剩余（未闭环，本修不可解）
补上 `values` 后 rrcheck 不再抛错，但**重放请求返回 0 字节**（站点对无「声明页会话」的重放不给内容，
首访恒是闸页）⇒ 需按站点头流程（登录信息「网址」填可用域名 + 站点会话），属**站点侧/需真实交互**。

### 其他三项（用户本轮清单）
- **咚漫其余分类「无内容」**：维持 `#405③`（站点侧：`genre` 页返回全站、按类过滤只对页面 JS 生效）。
- `#406` / `#407`：用户确认**正文已正常加载** ⇒ **结案**。
- **portable.exe 已重打**（含 `#409` 修复；`prepare-dist` + `electron-builder --win portable`）。

### 新登记
- **`#410`**：`cookie.setWebCookie(url, ck)` 本仓**未实现** ⇒ 落到 java Proxy 的「未实现返回空」兜底
  = **静默**（违反铁律 4；18AV `rrcheck` 用到）。非阻塞，待办。

## 第四十四批（同日追加）：`#410` 实现 `cookie.setWebCookie`（提交 `ff3f41a`）

### 缺陷
本仓**没有**这个方法（上游 `CookieStore.kt:41-53`）⇒ 落到 cookie/java Proxy 的
「未实现 → 返回空」兜底 = **静默**（违反铁律 4）。18AV 的 `rrcheck()` 用它给「过 18+ 声明闸」的
会话 cookie 落地：源脚本以为设上了，实际什么都没发生。

### 上游语义（逐行）
`baseUrl = getBaseUrl(url) ?: return` ⇒ `cookie.splitNotBlank(";")` ⇒
`CookieManager.removeSessionCookies(null)` ⇒ 逐个 `CookieManager.setCookie(baseUrl, it)`
⇒ 写的是 **Android WebView 的 cookie 罐，不落库**（落库是另一个方法 `setCookie`）。

### 本仓落点（**有意偏离，已写进代码注释**）
本仓无 Android WebView ⇒ 取**等价且真正生效**的落点 = **源级 CookieStore**：
上游只影响内置浏览器，我们同时影响后续所有请求（含 `java.ajax`）——**超集**，
且这是「给该源记住该 cookie」在本仓唯一能生效的地方。

### 改法
- 新增 `core/src/selector/web-cookie.ts`：`baseUrlOf`（含上游 `@js:` 前缀取传输主机那段语义）/
  `parseCookiePairs`（去空白项）/ `webCookiePairs` / `applyWebCookie` —— **判据唯一实现**。
- L1 `makeCookieStub` 新增 `setWebCookie`；原本地 `parsePairs` 改为复用唯一实现（消重复）。
- worker `cookie` 代理新增 `setWebCookie` → `rpc('cookieSetWeb')` → 宿主 `hostRpc` 分支
  （写同一个 CookieStore）⇒ **两侧同面**。
- 铁律 4：判据失败（url 非法 / cookie 空）`warnOnce` 留痕（结果与上游一致 = 不写）；
  **并给 cookie 代理的「未实现 → 空」补 `warnOnce`**（与 cache 桩 `cacheWarn(method:…)` 同判据族）
  —— `setWebCookie` 正是被这条静默吞掉的。

### 回归锁
`web-cookie-410.test.ts` **4/4**：判据（含 `@js:` / 非 http(s) / 空）+ 拆分 + **L1 真写入**（含非法 url 对偶）
+ **worker** 经 RPC 落到同一 CookieStore（计数池断言真进 worker）。

### 验证
core **674/674** · core tsc 0；bundle 已重打（补丁 3/3，含 `cookieSetWeb`）⇒ **需重启 3000**。
（portable.exe 仍含 `#409`；如需把 `#410` 也打进包，再跑一次 `electron-builder --win portable`。）

## 第四十五批（同日追加）：18AV 登录界面全空的根因 = `java.importScript` 未实现（`#411`）

用户真机：App 端登录页是一整套动态表单（网址 / 每日更新日期 / ArtPlayer 版本按钮 / 订阅源版本按钮 /
5 个 toggle / 3 个 select / 2 个按钮 …），**我们的对话框只有「打开登录窗口」**（静默退化成浏览器登录）。

### 根因（代码级，已核）
18AV 的 `loginUi` 是 `@js:` 模板串，**第一个字段名**就是：

```js
name: "ArtPlayer V${java.importScript('https://unpkg.com/artplayer/dist/artplayer.js').match(/artplayer.js.*v(.+)/i)[1]}"
```

而本仓 java 桩里 **`importScript` / `cacheFile` / `readTxtFile` / `deleteFile` 四个 key 零命中**
（`grep 'importScript\s*:' packages/core/src/selector/js.ts` = 0）⇒ Proxy 兜底返回 `''`
⇒ `''.match(/…/)` = `null` ⇒ `null[1]` **抛 TypeError** ⇒ **整个 `loginUi` 求值失败、字段数组为空**
⇒ 对话框退化成「浏览器登录窗口」。

上游语义（`JsExtensions.kt:455-462`）：`http*` ⇒ `cacheFile(path)`（下载并按缓存保存，**返回文件内容**）；
否则 `readTxtFile(path)`；**内容为空则抛** `NoStackTraceException`。即上游同样会失败，
只是 App 里网络通、`artplayer.js` 拿得到，所以 `.match(...)[1]` 能取到版本号。

### 修法（`#411`，待办）
① 实现 `java.importScript(url)`（同步取文本 + 复用既有 cacheFile 缓存语义；空内容按上游**抛**）
   与 `cacheFile/readTxtFile/deleteFile`（源里 `bfq()` 动作也用到）；
② **`loginUi` 求值失败必须留痕并显示在对话框**（现在完全静默 —— 违反铁律 4）。

## 挂账

- `#405③`（咚漫 `genre` 页服务端返回全站、按类过滤只对页面 JS 生效）
  —— 属「站点侧 / 需 WebView」范畴，维持挂账（`#405` 其余两项已结案）。
- `#406`：**内核已修**（`67626b0`，见第四十一批）；`#407`：**源侧已修**（boodo 图片 API）。
  ⚠️ 保留两条结论备查：
  ① 上游 `AnalyzeRule.evalJS` 的 bindings **没有 `$`**（`AnalyzeRule.kt:896-915`）⇒ 在 `<js>` 里
     裸写 `$.data` 属源侧写法错误（上游同样是 ReferenceError）；
  ② `<js>` 的返回值 = **最后一条表达式** —— `cache.delete('kkmh');` 收尾会把返回值变成 `true`
     （引擎侧症状就是「目录 0 章且**没有** tocError」：`parseChapters` 对 0 条返回 `undefined`，
     `engine.ts:2937`；`chapters` 字段直接消失）。
