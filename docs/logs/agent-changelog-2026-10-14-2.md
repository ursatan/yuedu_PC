# Agent 变更日志 · 2026-10-14（续）

> 接 `agent-changelog-2026-10-14.md`（第五十五~五十八批）。★ 口径：只追加，不改历史。
> 本文件为**当日第二卷**（前卷已接近 8000 上限）。

## 第五十九批（`#448`：② 下载 HTML 的落盘位 + 「同站页面交源规则」）

**用户复测**：① 返回 / ③ 返回顶端 / ④ 外观设置 **成功**；② 下载 HTML **失败**。另提一个口径问题（下 §2）。

### §1 「下载 HTML」的最后一段（`java.downloadFile`）

链路：源自绘的 ⬇️ → `downloadThread()` → `dlSave()` 三条通道 —— ① `java.downloadFile(hex,url)`
② `java.downloadFile('data:text/html;base64,…')` ③ `<a download>`（Blob，源作者注明「Legado 内置 WebView
不支持 blob:」）。`#447` 只管到「抓楼层能通」（proxy 补 `ACAC`），通道 ①② **我们不实现** ⇒ 一直落到 ③，
而**沙箱 iframe 里的 `<a download>` 不可靠**（不透明 origin；即使补了 `allow-downloads`）⇒ 弹窗有、文件无。

修：
· **垫片**（`apps/web/src/utils/html-shell.ts`）：实现 `java.downloadFile(content[, url])` —— 就地解码
  （`hex` → `Uint8Array` → `TextDecoder('utf-8')`；或 `data:base64`），文件名从 `url` 尾巴推
  （`…/_x8dl_<tid>.html,{"type":"html"}`，**选项尾 `,{…}` 对内容与 url 都要切掉** —— 漏切时 `atob` 会抛，
  探针实测返回空串），并**同步返回非空文件名**（源据此判 `if(rel) ok=true`，返回空它又去走 ③）。
· **宿主**（`ReaderOverlay.onReaderJavaMessage` 的 `downloadFile` 分支）：**在顶层文档**落盘
  （`Blob` + `<a download>`；顶层不在 sandbox 里，Web 端与桌面端同一份实现）并 toast 文件名。

锁：`tests/html-reader-java.test.ts` 新增 1 条（hex 形态给 `_x8dl_348.html` + 文本「帖子」；`data:base64`
形态给默认名 + `<p>你好</p>`）。
⚠️ 端到端**抓楼层**那一段在 jsdom 里复现不出来（源的 `_t()` 在 jsdom 不填 `tid` ⇒ 按钮自己 return
「✘ 页面未就绪」）；但 `Gt` 是在**与渲染同一条语句里**赋值的 ⇒ 真实浏览器里页面渲染成功即 `Gt` 已就位，
按钮不会卡在那一步。⇒ 最后一段以「单元锁 + 用户复测」定案。

### §2 用户 ASK：正文里的「相关推荐」链接点开只加载**原页面**，要不要继续交给源规则？

**答：应该，且已按判据实现。** 这正是上游 `shouldOverrideUrlLoading` 的落点（语料实证：命中的源里
都是 `java.open('rss', url)` + `return true` —— 即「拦截下来按源规则重新解析」）。本仓该字段仍
**UNSUPPORTED**，所以用**判据**做默认实现（`apps/web/src/utils/source-site.ts`，与 `#440` 启动页分流
**同一份**判据，不再各写一份）：

| 目标 URL | 去处 |
|---|---|
| 命中本书章节（`findChapterIndexByUrl`） | 换章（原行为，不动） |
| **同站 且 像页面** | `readFirstDirect` ⇒ RSS `detail` ① 形态（`req.id` = 带 `link` 的 payload）⇒ 单章 ⇒ `content()` 跑源的 `ruleContent` ⇒ **源的正文规则全部生效**（与「卡片点文章」同一条通路） |
| 异站 / 资源类（图片·媒体·压缩包·附件…） | 页内浏览器 `navGo`（原行为） |

「像页面」判据（`looksLikePageUrl`）**必需**：论坛的附件链接（千白羽 `<a class="att" …>`）与图集原图
都是同站资源，一律送去「按源规则解析成正文」会让用户点附件得到一张解析失败的空页（新引入的回归）。

**待用户确认的口径**：同站是**默认**判据（不区分 URL 模式）。⇒ **已在第六十批补上更精确的一层**：
源自己声明的 `shouldOverrideUrlLoading` **优先**，同站判据退为兜底（91吃瓜等未声明该字段的源仍靠它）。

## 第六十批（`#449`：② 真因在「源的取数通道」· `shouldOverrideUrlLoading` 现在就支持）

**用户复测**：①③④ 已成功；② 仍失败，提示是 **「✘ 未获取到楼层内容」**（不是「页面未就绪」——
说明按钮**过了** `Gt` 那道闸、抓楼层真的跑起来了，只是**一个字节都没进来**）。
另（口径质疑）：「完成 `shouldOverrideUrlLoading` 支持；**为什么是 D13 的事？现在不能支持么？**」——答：可以，已做（§2）。

### §1 ② 抓楼层全空的真因（**不是**解析、也不是 CORS 头）

先用可执行探针把嫌疑逐个排除（都不打印正文，只看长度/结构/错误）：
· `window.parse`（= 源的 `_t`，导出在 window 上）对「第 1 页当初解析成功的 `SRC` 原文」与
  「抓楼层时经 `/api/proxy` 拿回的 HTML」**结果完全一致**（`tid=348`、`items.len=2`）⇒ **解析没坏**、
  proxy 注入的 `<base>` 也不影响；
· `/api/system/errors` 为空 ⇒ 那几次抓取**在服务端没报错**；
· 源的 `downloadThread()` 收集条件要求 `items[].pid` 存在且非 `'0'` ⇒ 只要解析成功就该有楼层。
⇒ 只剩「**客户端这次 fetch 根本没成功**」。

真因是**我们自己把它带偏的**：源脚本取数走 `Dt()`/`Wt()`，语义是「**有 `window.ajaxAwait` 就用它**、
没有才退回 `fetch`」；而 `#446` 起壳层垫了 `window.java` ⇒ 源自己的初始化顺手装了一个**坏包装**
（`window.ajaxAwait=function(j){return window.java.ajaxAwait(j)}`，而 `java.ajaxAwait` 并不存在）
⇒ 调用即抛 ⇒ 退回 `fetch(u,{credentials:'include'})`，那条路**依赖 NET 桥把 URL 改写到 `/api/proxy`**
（任何一环没接住就是**直连源站** ⇒ 不透明 origin 下 CORS 必失败、且服务端看不到请求）⇒ 抓楼层全空。

**修**：`window.ajaxAwait` / `window.postAwait` **改由垫片自己实现一条受控通道**（不依赖 NET 桥）：
相对 URL 先按 `document.baseURI` 解析成绝对，再打 `/api/proxy`（服务端补源 header/Referer/Cookie）；
**失败必须 reject**（返回空串会让源把「空响应」当成功、不再退回）并把原因 `toast` 出来
（铁律 3：兜底留痕）。`buildHtmlDoc` 把 `origin`/`sid` 传给垫片（两边本来就在作用域里）。
锁：`html-reader-java.test.ts` +1（相对 URL → 绝对化 → 代理地址 · 非 2xx ⇒ reject + toast · ORG 空 ⇒ reject）。

### §2 `shouldOverrideUrlLoading` 现在就支持（**它不是 D13 的内容**）

用户说得对：D13 是「桌面端 Chromium 做**常驻 WebView 会话**」（真 Cookie/真 history/`loginUi`）；
而 `shouldOverrideUrlLoading` 只是**一段源自己写的 JS 判定**（`url` 在作用域，返回 true = 拦截），
**现在就能支持**。语料 240 源里 9 个声明了它（千白羽那个 1424 字，特判 `mod=viewthread|forumdisplay` /
`mod=post&action=edit` / `webnote.cc/p/<id>` / `mod=attachment`）。实现三层：

1. **引擎下发**（`contentHtml()`）：`window.__yueduShouldOverride=function(url){try{return eval(<字段原文>)}catch(e){return false;}}`
   —— 用 `eval` 是为**两种形态都容**：表达式形态（千白羽，返回值即判定）与纯语句列表形态（靠副作用）。
2. **导航桥优先询问**（`buildNavBridge` 的 `shouldOverride(u)`）：判 true ⇒ **拦原生跳转**；
   同时用**探针接管 `java.open`**、求值后**原样重放** ⇒ 「源要接管」与「报文给宿主」两件事都成立，
   且**不会重复处理**（探针期间不报文）。`hit()`（点击）与 `window.open` 覆写**两个入口**都走它。
3. **分层**：源声明优先；源没声明或判 false ⇒ 才用 `#448` 的「同站且像页面 ⇒ 交源规则」兜底
   （**必需**：用户报的 91吃瓜**没有**声明该字段，靠的就是这条兜底）。
   `java.showPhoto`（附件分支）**未实现** ⇒ 那类链接回落到兜底判据（留账）。

★ **踩坑（值得记）**：`shouldOverride` 一开始被我写在 `hit()` **内部** ⇒ `window.open` 覆写里
**引用不到它**、又被外层 `try{}catch{}` 吞掉 ⇒ **静默回落到原生 open**（两条既有测试抓到了：
「`window.open` 改为上报」与「`html.reader` in-doc name 放行」）。函数声明必须放在 **IIFE 顶层**。

## 基线（第六十批后）
core 714 · engine-rss 119 · apps/server 126 · **apps/web 513**（+3）· facade 78 · engine-legado 236 ·
engine-maccms 40 · `tsc`/`vue-tsc` 零错误。改 **engine-rss + web** ⇒ **已重打 server bundle + web dist +
portable.exe + 重启 3000**；线上实证内容 HTML 含 `window.__yueduShouldOverride=function(url)` ✓。

**待用户复测**：② 下载 HTML（真落文件）· 91吃瓜「相关推荐」链接（交源规则渲染）· 千白羽详情页
站内帖/板块链接（现在由源自己的 `shouldOverrideUrlLoading` 主导）。

## 第六十一批（`#450`：与 Legado 对齐 —— 两个「为什么不一样」的诊断 · 本地源码为准）

**用户复测**：② 下载 HTML **正常生成**（`#449` 结案）；另提两问 + 一条硬证据，并纠正我「不该去 GitHub 核契约」
（本机 `F:\yuedu_PC\legado` 就是完整源码）。

### §1 「正文页链接响应为什么不一样」—— **已结案：两边默认都会跳**

本地源码 `ui/rss/read/ReadRssActivity.kt:769-790`：**源声明 `shouldOverrideUrlLoading` 且求值判 true 才拦截**；
否则落到 `handleCommonSchemes` ⇒ `http/https → false`（**放行 WebView 自身导航**）、`legado|yuedu → 导入页`。
⇒ 91吃瓜 没声明该字段 ⇒ **Legado 点「相关推荐」= 加载原页面**；我们同样会跳。用户重新导入后复测一致 ✓。
我们额外的一层（`#448`）是「**同站且像页面 ⇒ 交源规则重渲染**」——**比 Legado 默认更贴合源规则**；
若要两端逐字一致 ⇒ 源里补 `shouldOverrideUrlLoading`（两端都执行：Legado :775-778 / 我们 `#449` 导航桥）。

### §2 「解密规则在安卓无效 —— 我们和 Legado 的解密引擎不一样？」

**不一样的不是算法，是「用了哪个 Java API 的版本面」。** 上游契约（本地源码）：
`utils/ImageUtils.kt:38-55` —— `coverDecodeJs` 的 `result` = **`java.io.InputStream`**（另有 `src`），
**返回值必须是 `ByteArray`**，且失败只 `AppLog.putDebug`（**不提示** ⇒ 用户只看到「无效」）。
`help/JsEncodeUtils.kt:32-76` —— `java.createSymmetricCrypto(transformation,key,iv)`（key/iv 有 String 重载）✓。

语料 91吃瓜 写的是 `result.readAllBytes()` —— `InputStream.readAllBytes()` 是 **Java 9+/Android 13(API 33)+**
才有的方法 ⇒ 老安卓 `NoSuchMethodError`。我们这边能跑是因为 `result` 是**挂了流方法的 `Uint8Array`**
（`core/src/selector/image-bytes.ts`：`readAllBytes/available/readBytes/close` 非枚举挂载；
`createSymmetricCrypto` 的 `toBytes` 见 `instanceof Uint8Array` 直接收）⇒ **同一写法在我们这边有实现**。
**两端都认的写法**：`.decrypt(result)`（Legado 走 hutool `SymmetricCrypto.decrypt(InputStream)`）。

### §3 七猫高清 `wrong final block length` = 「把明文当密文解」

实测证据链：① 经 `/api/proxy`（带 sid）取 `getList` ⇒ **合法密文**（14232 字符 base64 → 10672 字节，`%16=0`）；
② 我们引擎跑 `category` ⇒ `SELECTOR_MISS@parse`（JS 抛错被吞成 0 条），workshop 里能看到真错 `1C80006B`；
③ **同源 `ruleContent` 早就有 `if (txt.charAt(0) !== '{')` 的「明文直放行」守卫** —— 它的存在本身就证明
「同一站点对同一 UA 会回明文」；`ruleArticles` **没有**同款守卫、无条件 AES ⇒ 明文当 base64 解 ⇒ OpenSSL 报错。
⇒ **属源侧**：把 `ruleArticles` 与 `ruleContent` 对齐（补守卫）。

**★ 补正（同日，用户粘贴完整规则后复测）**：补了守卫就不再抛 OpenSSL 错，但变成 `SELECTOR_MISS@parse`（0 条）。
实测（只打长度/结构）三路对照：经 `/api/proxy`（带 sid）与**用源 header 的 UA 直连**取 `getList` —— **两者字节完全一致**
（14232 字符 → 解密得到 **40 条**）⇒ 引擎这条路**本来就通**；真因在**最后那行选择器**：
解密后的 JSON 是**顶层** `page,pageCount,pageSize,records,total`（**没有 `data` 包裹**），而规则写 `$.data.records[*]` ⇒ **恒 0 条**。
另：站点 `index.htm` / `list.html` 都只回 **3315 字**的 uniapp 空壳（正文与「请点击这里进入本网站」按钮都是**前端画的**）
⇒ **任何 HTML/渲染类规则注定 0 条**，「渲染层回落已尝试仍是 0 条」正是这个原因；只有 `/app/movie/getList` 这条 API 路可行 ✓。
⇒ 改法：末行 `$.data.records[*]` → **`$.records[*]`**（顺带：`rulePubDate=$.releaseDate` 应改 `$.updateTime` —— 首条字段名实测为
`viewKey,title,poster,duration,updateTime,cid`）。

**★ 补正 2（同日，列表出得来之后）**：
· **封面**：`poster` 是**相对路径** `/data/cover/2026/*.jpg`；加主域 `www.92cabw.com` ⇒ **404**（1163 字节 text/html）⇒
  规则把图片当文本 `java.ajax` 抓，抓到的是 404 页 ⇒ 封面坏。实测真图在 **`https://h1.ychbkj168.com` + 同路径 ⇒ 200 `image/jpeg` 22034 字节（JPEG 魔数 ff d8 ff e0）**（该主机取自 detail 的 `playUrl` 主机）；
  ⇒ `ruleImage` **应直接返回绝对图片 URL**（别再 `java.ajax` 抓下来当 data:）。
· **正文**：`getDetail` 解密后是 `{data,errCode,msg}`，而 **`playUrl` 直接挂在 `data` 上**（`data.sourceInfoListVO` 条数 **0**）
  ⇒ 规则读 `d.sourceInfoListVO[0].playUrl` 恒 undefined ⇒ 视频标签不产出 = 正文空。字段实测：`data` 有
  `playUrl(host h1.ychbkj168.com, 是 m3u8)/playUrl2/mp4Url(host down.mm7878.com)/downloadUrl/duration/…`。

**★ 补正 3 —— `@text` 在 `<script>` 上两引擎语义不同（91吃瓜 ruleImage 在 app 端不匹配的真因）**：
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

