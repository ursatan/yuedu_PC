# Agent 变更日志 · 2026-10-14（三卷）

> 接 `agent-changelog-2026-10-14-2.md`（第五十九~六十一批）。★ 口径：只追加，不改历史。
> 本卷承接「第六十一批（`#450`/`#451`）与 Legado 对齐」的**逐条诊断与最终写法**（二卷已接近 8000）。

## 第六十一批 · 补正 2 —— 七猫封面 / 正文

· **封面**：`poster` 是**相对路径** `/data/cover/2026/*.jpg`；加主域 `www.92cabw.com` ⇒ **404**（1163 字节 text/html）⇒
  规则把图片当文本 `java.ajax` 抓，抓到的是 404 页 ⇒ 封面坏。实测真图在
  **`https://h1.ychbkj168.com` + 同路径 ⇒ 200 `image/jpeg` 22034 字节（JPEG 魔数 ff d8 ff e0）**（该主机取自 detail 的 `playUrl` 主机）；
  ⇒ `ruleImage` **应直接返回绝对图片 URL**（别再 `java.ajax` 抓下来当 data:）：
  `$.poster@js:/^https?:/.test(String(result)) ? String(result) : 'https://h1.ychbkj168.com' + String(result)`
· **正文**：`getDetail` 解密后是 `{data,errCode,msg}`，而 **`playUrl` 直接挂在 `data` 上**（`data.sourceInfoListVO` 条数 **0**）
  ⇒ 规则读 `d.sourceInfoListVO[0].playUrl` 恒 undefined ⇒ `<video>` 不产出 = 正文空。字段实测：`data` 有
  `playUrl`(host `h1.ychbkj168.com`，是 m3u8) / `playUrl2` / `mp4Url`(host `down.mm7878.com`) / `downloadUrl` / `duration`…
  ⇒ 改法：`var u = d.playUrl || d.mp4Url || d.downloadUrl || (((d.sourceInfoListVO || [])[0]) || {}).playUrl || '';`

## 第六十一批 · 补正 3 —— `@text` 在 `<script>` 上两引擎语义不同（91吃瓜 ruleImage 在 app 端不匹配的真因）

本地 Legado `AnalyzeByJSoup.kt:229-267`：`@text` → jsoup `element.text()`；而 script 的内容是 **DataNode**，
jsoup 的 `text()` **不包含它** ⇒ **`script@text` 在 Legado 恒为空** ⇒ 正则自然不匹配；本仓的 jsoup 仿真对 script
返回脚本体 ⇒ 我们这边能匹配 ⇒ 同一规则两边表现不同。**两端通用写法：`@html`**（Legado 走 `outerHtml()`
（`<script>…</script>` 含包体）、本仓走 innerHTML（就是脚本体）⇒ 两边都含脚本体，正则照常命中）。
实测（三种 UA：源 UA / 安卓 WebView / 裸 UA，页面 176242 字完全一致）：`.post-card=17`、`.post-card script=17`，
**17/17 命中** `loadBannerDirect` 正则 ⇒ 规则与正则本身没问题，唯一障碍就是 `@text` 的语义差。

**★ 补正 3b（用户报 `@html` 后「多匹配了」= 值不是干净 URL）**：用户看到的值形如
`https://air.bstbkkwk.cc/<script type="text/javascript">\n  <图片URL>` —— 这是**整段脚本没被替换掉**的形态：
`@html` 给的是 `<script …>…</script>`（Legado `outerHtml`），若 `##` 的**替换没把整段吃掉**，残段会原样留在值里；
而 Legado 对 `ruleImage` 这类结果会按「相对路径绝对化」**拼上站点域** ⇒ 就成了 `https://air.bstbkkwk.cc/<script…>`。
⇒ **替换正则前后都要有 `[\s\S]*` 把整段吃掉**，并把捕获锚到「图片后缀」上（实测 17/17 都能取到）。最终写法：
`.post-card script@html##[\s\S]*loadBannerDirect[\s\S]*?[`'"](https?:\/\/[^`'"]+?\.(?:jpe?g|png|webp|gif))[`'"][\s\S]*##$1`
另实测：每张卡 **img=0 / script=1**（17 张全同）⇒ 图片只能从脚本取，且**每卡 1 个 script** ⇒ 正常不会「多匹配」多行。

**本轮无内核改动**（结论均为源侧写法/契约差异）⇒ 未重打 bundle、未重启 3000。诊断脚本与改法已交用户。

## 第六十二批（`#452`）· 图片链接正则 & 图片解密「兼容 Legado 写法」

> 用户口径（原话）：「以上关于图片链接正则和图片解密的规则方面，**我们要兼容 legado 写法**」= 改**内核**，不再让源迁就我们。

**(A) 图片链接正则 / 选择器 —— 本仓本已兼容，无需改动**
· `##匹配##替换`：`packages/core/src/selector/analyze.ts` 的 `applyClean` 已按 Legado `replaceRegex/replacement/replaceFirst`
  实现（默认 replaceAll、`replaceFirst` 才只替首个；正则走 `compileKotlinRegex`）⇒ 与 Legado 逐字同语义。
· 取值名：`selector/css.ts` 支持 `text/textNodes/ownText/all/outerHtml` ⇒ **`@html`/`@all` 是两端通用写法**。
· 唯一差异（超集，不破坏任何 Legado 写法）：`@text` 对 `<script>` —— Legado 的 jsoup `text()` **不含 DataNode** ⇒ 恒空；
  本仓 jsoup 仿真返回脚本体 ⇒ 能匹配。故脚本取图应写 `@html`（见本卷「补正 3」）。

**(B) 图片解密 —— 补齐 Legado 的 Hutool 方法面**
`coverDecodeJs` 的 `result` 上游是 **`java.io.InputStream`**（`ImageUtils.decode`），源用 hutool `SymmetricCrypto`
（`help/JsEncodeUtils.kt`），其 `decrypt(data)` 的 data 可为 **byte[] / InputStream / String**（String 走 `SecureUtil.decode`：
全 hex 按 hex，否则 base64）。本仓原先只接 `Uint8Array`、且把字符串当 UTF-8 明文 ⇒ 两类 Legado 写法都解出垃圾。
· `packages/core/src/selector/image-bytes.ts`：新增 **非枚举** `read()`（独立游标，读到尾 -1）/ `skip(n)` / `readNBytes(n)`
  （`readAllBytes()` 仍**非破坏性** —— 语料实证源常先取副本再切片、之后还要用 `result`）。
· `packages/core/src/selector/js.ts`（`createSymmetricCrypto` 内）：`toBytes` 增「任何带 `readAllBytes()`/`read()` 的对象」兜底；
  `decrypt(d)` 改为**字符串走 `decodeAutoCipher`（全 hex 按 hex，否则 base64）**。
· 回归锁：`__tests__/image-bytes.test.ts` ⑥（read/skip/readNBytes + 与 readAllBytes 独立）+ ③ 扩列；
  `__tests__/java-bridge.test.ts` 新增 2 条（`decrypt(String)` 的 base64/hex 两分支 · `decrypt(流对象)` 的 readAllBytes/read 两路）。

**验证**：core **717**（+3）· engine-legado **236** · `tsc --noEmit` 零错误；已重打 server bundle 并重启 3000（mode=bat）。
**未做**：无源侧改动（全在内核）；`@text`↔`@html` 差异**不给两端做统一**（`@html` 即通用写法）。
