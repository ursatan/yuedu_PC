# agent-changelog-2026-10-14-4（第六十四批）

> 接 `agent-changelog-2026-10-14-3.md`（第六十一~六十三批 · `#450`~`#456`）。★ 口径：只追加，不改历史。
> 本卷起于用户 2026-10-14 实测的**「RSS 源仓库（官方纯净）导入回归」**。

## 第六十四批（`#457`）· 源仓库导入回归 —— `/api/proxy` 不该给**纯文本**打文档补丁

**用户报障（原话）**：「RSS源，源仓库(官方纯净),导入功能回归：如图，本来应该是 json 文件网址，
现在变成了：`<base href="…index/durl/add.html?data=…"><script>…history.replaceState…</script>` + 网址 ⇒ 导入失败」。

**(A) 根因（真机复现，证据链完整）**
· 实测 `https://www.yckceo.com/index/durl/add.html?data=<b64>` 的上游响应体 **只有 62 字节**，
  内容就是**一行纯文本**：`https://www.yckceo.com/d/e5d4ecc64b4c21055ad6a3f9f5d65c26`（"临时生成地址"）。
· `/api/proxy` 的文档补丁（`#435` 的 `<base href>` + `history.replaceState`）**判据只看响应头**：
  `if (!partial && /html/i.test(type))` —— 该站把这个纯文本接口回成了 `text/html` ⇒ 补丁照打
  （`proxy-doc.ts` 的闸门在**调用点**，不在它自己）。
· 于是经代理回传的 body 变成：`<base href="…add.html?data=…"><script>…</script>https://…` ——
  **与用户截图里的字符串逐字一致**（代理副本 487B = 上游 62B + 补丁 ≈425B）。
· 而 yckceo 站内「网络导入/生成地址」弹层是**读这段响应**来填"地址"的：页面在**我们的沙箱壳**里跑
  （`buildNetBridge` 会把 `fetch`/XHR 改写到 `/api/proxy`，同源请求也要走）⇒ 拿到的就是被污染的"HTML"
  ⇒ 用户复制到我们导入框 ⇒ 被「请输入 http(s) 开头的地址」拒掉。
· ⇒ **只看 `content-type` 不够，必须看 body 形状**。这不是显示层的选择问题（真 view / iframe 都一样会中招，
  因为污染发生在**代理出口**）。

**(B) 修法（一处判据 + 一处调用点）**
· 新 `packages/core/src/net/doc-shape.ts` 的 `looksLikeHtmlDocument(body)` —— **唯一判据**：
  前 2KB 内出现 `<!doctype html` / `<html` / `<head` / `<body` 任一标签 ⇒ 文档；
  首字符 `{`/`[`（JSON）、只剩文本/清单/空白 ⇒ **不是文档**（保守：宁可少注入也不污染）。
  （core `index.ts` 导出，服务端路由与 web 取页共用同一份。）
· `apps/server/src/index.ts` 的闸门改为 `!partial && /html/i.test(type) && looksLikeHtmlDocument(docText)`
  （顺带把 `decoded ?? buf.toString('utf8')` 提出成 `docText`，不再算两遍）。
· `#435` 的播放器修复**未受影响**：真播放器页都含 `<html`/`<head`（判据正例）。

**(C) 回归锁与验证**
· `apps/server/src/__tests__/proxy-doc.test.ts` +2：① 判据正反例（**实测原样**的一行 URL / JSON / m3u8 / 空白 / 2KB 外 `<html` ⇒ 不算文档；doctype/html/head ⇒ 算）；② 接线锁（闸门必须 content-type **且** body 像文档，判据必须来自 core）。
· 真机复核（重启 3000 后 `curl /api/proxy?u=…`）：返回**干净的一行 URL**（`https://www.yckceo.com/d/e5d4…`），
  补丁不再出现 ⇒ 弹层里的"生成地址"恢复干净 ⇒ 可导入。

**验证**：server **131**（+2）· core **717** · `tsc` 零错误 · docs-size 超标 **0**；bundle 已重打、3000 已重启。
**未做（明说）**：`buildHtmlDoc`（阅读页显示层）对**非文档 body** 仍会注入 `<base>`（`ReaderOverlay` 的 `htmlDoc`
无条件包壳）——本次报障不由它引起（污染在代理出口已修），但"在阅读页里打开一个纯文本地址"仍可能被注入；
按用户口径列为待办，不擅自扩大改动。
**另记待办（用户已提出、等拍板）**：真 view 下的①嗅探（需挂 partition `webRequest` 收流接既有嗅探管线）
②规则注入排版的 UI（通道 `webview-exec` 已有）③`openWeb`/启动页是否改「直接 view 显示」。

## 第六十五批（`#458`）· 发现页切分类超时（桌面桥并发/抢 view）+ 发布包不带内置源

**用户报障（原话）**：「RSS源：苹果MCS·影视小说聚合：发现页：切换分类，超时」；
另问：`[proxy] 上游 403，换 Referer 重试：18av.luoyacheng… → www.susmeat.com` 这两个 Referer 从哪来。

**(A) 桌面桥两处确定性缺陷（`#453` 引入）**
· **同键并发**：并发闸门是**全局 2**，同一会话键可同时跑两次 `/render` ⇒ 同一只 `WebContentsView` 上
  后一次 `loadURL` **打断**前一次，而 `did-fail-load` 的 ABORTED(-3) 被按"重定向中"忽略 ⇒ 前一次一直
  等到 20s 硬超时才回空 —— 用户看到的就是「切分类超时」。修法：**按会话键串行**（`keyChains`；不同键仍并行）。
· **抢 pinned view**：后台渲染与界面共用同一只 view 时，`attachToHost` 会把它从主窗口摘下再导航 ⇒
  等于把用户正在看 / 正在登录的页面抢走。修法：`viewPool.peek(k).pinned` 时**另造一次性 view**（只借
  partition，不借可见的那只），渲染完摘掉 + 关闭。
· 验证：desktop **46** 全绿（`main-smoke` 的接线用例覆盖池 / 键 / partition 合同）。

**(B) `/api/proxy` 重试日志加自证字段（回答"那两个 Referer 从哪来"）**
· `refererChain` 是**纯函数**（服务端不存任何"浏览史/上个规则的残留"）：输入只有 `sid→srcSite`、
  `?r=→explicit`（引用页）、资源自身 origin、源 header 规则里的 Referer；**日志里的第一档 = 该请求 `sid`
  对应源的站点**。⇒ 要判断"是不是串源"，先看那次请求的 `sid`。
· 修：日志补 `sid` / `srcSite` / `档 n/m`，下次一眼看出这档是谁推的。

**(C) 发布包不带任何内置源（用户拍板）**
· 口径：**只提供浏览辅助平台，不提供任何源规则**（PC / web / server 都不带内置书源与 CMS 源）。
· 动作：删 [package.json](file:///f:/yuedu_PC/apps/desktop/package.json) 的 `extraResources`（`book-482`/`cms`
  两条 —— 指向 release 下**本就不存在**的目录，正是长期打包告警的来源）。
· 实测确认：`release/win-unpacked/resources/` 下两者**都不存在**、`apps/desktop/` 下也无残留 ——
  `prepare-dist.mjs` 的 release 分支本来就「不拷源目录 + 主动删残留」，这次只是把口径写明并消掉告警。

**验证**：desktop **46** · server **131** · `tsc` 零错误 · docs-size 0 超标。
**待办（用户已拍板，未开工）**：B1 网页型源改真 view 直显（占整个阅读层 + 三步注浆：基础垫片 →
`ruleContent.webJs`（RSS 再叠源级 `injectJs`）→ `sourceRegex` 交给 B2）· B2 真 view 内嗅探（partition
`webRequest` 收流 + 既有嗅探管线）。

## 第六十六批（`#459`）· 渲染专用 tab + 8s 预算 · 三浮层 Esc 层级栈 · RSS 图集放开图高上限

**用户报障（原话）**：「① 阅读浮层/播放器浮层/详情浮层等界面**都会因鼠标点击界面外部而关闭**，修正：
只能通过关闭按钮、Esc（**只关闭/退出当前**）关闭；点浮层界面外部不关闭。② 多个 RSS 源发现页
**分类/正文加载超时**（饭团动漫/逆次元/MCS 登录界面切源），网站浏览器可达：网络/源侧/引擎侧问题？
③ RSS 源**图片显示宽图不是 CSS 设置的 100%**（24凹凸吧/凹凸吧/24MM），是接管滚动的原因么？
④ 逆次元：正文空白，有嗅探 dock。」

**(A) 服务端渲染：抢用户登录 tab + 无上限预算（主症真因，两条都要修）**
· 旧 `renderInSession` 用 `pickPageTarget(s)` —— 它会**认领 `s.pageTargetId`（= 用户在登录窗里看的那只 tab）**
  并 `Page.navigate` 走 ⇒ 「用户开着登录窗，点别的源，登录页被顶掉」。
  修：`BrowserSession.renderTargetId` + `createRenderTarget()`：**每渲染新开一个后台 tab**（`background:true`，
  不被支持则回落），渲染完**关掉**；`pickPageTarget`/`closeBlankTabs` 都排除它。
· 旧 `RENDER_TIMEOUT_MS = 25_000` 且**对调用方无时限**；引擎侧护栏只有 12s（`core/net/traffic.ts`
  `instant.timeoutMs`）⇒ 引擎早放弃、渲染仍占 CDP 连接与同键队列位 25s，连续几次就把服务端拖到
  ping 不通（用户报的「服务状态卡离线，一段时间后恢复在线」）。
  修：`RENDER_BUDGET_MS = 8_000`（`SessionRenderOptions.timeoutMs` 可覆盖）+ **整段 `Promise.race`**
  （连 CDP 命令一起受约束），到点返回 `''` 回落下一层；`waitForLoad` / `delayMs` 同受一个 `deadline` 约束。
· 锁：`browser-session.test.ts` +2（源码层锁「不碰 `pageTargetId`」「整段 race」「delayMs 受预算」）——
  真起浏览器只能证「能跑」，证不了「不抢用户的 tab」。

**(B) 浮层交互：去掉「点外部关闭」+ Esc 只退最上层（唯一实现 `apps/web/src/utils/esc-layer.ts`）**
· 旧写法是「每个浮层各挂一个 `window keydown`，靠 `document.querySelector('.pl-mask'/'.se-mask')` 互相让位」
  —— 多一层就漏一处，退化成**一次 Esc 关两层**。
· 新：`pushEscLayer(close)` 显式栈（打开入栈 / 关闭出栈），全局**只挂一个捕获阶段** `keydown`，
  只把 Escape 交给**栈顶**。阅读/播放/详情三浮层接入；阅读浮层内部按「从里往外」逐条 `return`
  （备注 → 阅读样式 → 规则编辑器 → 高亮列表/样式 → 起效替换/手动规则 → 净化规则 → 缓存 → 换源 →
  字典 → 选区菜单 → 目录/书签 → `closeTopLayer`），并**代管**原先没人管的子层。
· ⚠️ **刻意不 `stopPropagation()`**：子对话框（加入书架/净化规则…）仍各自处理 Esc，拦断传播会
  让它们关不掉、反倒把后面的浮层关了。
· 三处 `@click.self`（`.se-mask` / `.pl-mask` / `.vd-mask`）**全部去掉**（`.se-mask` 连 `onMaskClick`
  的「mousedown 也在背景上」闸门一起删——那个闸门本就是为「拖选误关」打的补丁）。
· 锁：`apps/web/tests/esc-layer.test.ts`（4 条：栈语义 + 幂等 + 输入框让位 + 三浮层接线/关闭按钮仍在）。

**(C) RSS 图集「宽图不是 100%」= `#212` 的 `90vh` 被 `#432` 激活（用户猜的「接管滚动」是对的）**
· `#212` 给壳里 `img` 加 `max-height:90vh`（为 epub 整页插图）；当时 iframe 是**按内容高度撑开**的
  （`vh` ≈ 内容全高 4875px）⇒ 这条上限**几乎永不生效**（原注释还写着「对 RSS 文章页无副作用」）。
· `#432` 把 iframe 改成**定高自滚** ⇒ `vh` = 正文格可见高 ⇒ 上限**真的生效**；而**替换元素在
  `max-height` 绑定时宽度会按比例一起被压** ⇒ 竖长图（图集类 RSS 文章主形态）只渲染出半宽、两侧留黑。
· 修：`html-shell.ts` 拆两档 `IMG_CSS`（`capTall` / `noCap`），`HtmlShellOpts.capTallImages`
  **缺省 `true`**（epub 语义不变）；`ReaderOverlay` 传 `capTallImages: !r.rssArticle`。
· ★ 取舍：**不提权 `width:100%`** —— 站点常用 1×1 占位 gif（`jquery.lazyload`），强拉 100% 会把
  占位符撑爆版面；只放开高度上限即可让大图铺满。
· 锁：`apps/web/tests/html-shell-image-fit.test.ts`（3 条：缺省仍是 90vh / 关上限时不得提权 width /
  接线点 `!r.rssArticle`）。

**(D) 「多源分类/正文超时」归因 = 网络（不是源侧、不是引擎侧）——证据链**
· 手测同一域名解析出的 4 个 Cloudflare 边缘 IP：`acgfta.com` 的 `172.67.149.221`/IPv6 **TLS 600ms 通**，
  而 `104.21.95.247` **TLS 握手卡死 9.3s**；同一 URL 连打 4 次 ⇒ 2 次 5.4/8.6s 成功、2 次 10s 超时。
  ⇒ 同一域名的不同 IP 差 9s+ = **链路/边缘问题**，不是规则问题。
· 浏览器能开而 Node 超时：浏览器做 Happy Eyeballs / HTTP-3 并**换 IP 重试**；本仓出站固定走
  `#332` 的加固 dispatcher（关 `autoSelectFamily`）——它解决了「IPv6 黑洞整体等 10s」，
  但**TCP 能连、TLS 卡死的坏 IP 仍会被选中**（`net.connect` 认为已连上，不会换地址）⇒ 留账，本轮不动。
· 当前实测（重启态、`#332` 生效）：`/api/run` 饭团动漫 category **200 / 2.7s / 真条目**、
  逆次元 category **200 / 3.7s**、苹果MCS category **200 / 2.2s** ⇒ **三源当下全通**；逆次元正文
  3 次连测仍 `502 请求超时（>12000ms）`（`RssEngine.fetchArticleContent → fetchText`），
  同刻系统 curl 三个 URL 全部 25s 超时 ⇒ 站点当下就是慢（属「站点侧不可控」，不记回归）。
· 服务端出口**当前是直连**（`/api/network-proxy` = `enabled:false`；注册表 `ProxyEnable=0`）；
  这类 Cloudflare 站要稳，可自行给服务端配本机代理（`/api/network-proxy` 或设置页开关）。
· 逆次元「正文空白 + 有嗅探 dock」的判据：其 `ruleContent = ".player_m@all&&.dplayer-controller@all"`
  ⇒ 正文是 **DPlayer 页**（脚本 + `quality[].url` 都在），dock 来自引擎的**静态媒体抽取**；
  空白 = 那一刻 `content` 请求超时（或页内 `/skin/DP.min.js` 没加载出来），与 dock 是两个独立结论。

**验证**：web **522**（+7）· server **133**（+2）· `tsc` 零错误（web / server）· docs-size 超标 **0**
（backlog 折叠 `#212`/`#399`~`#452` 两行 ✅，project-status 折叠 `#212`/`#217`/`#331`/`#372`~`#429` 一行）；
web dist + `server-bundle.mjs` 已重打、3000 已重启。
**未做（明说）**：① `#332` dispatcher 对「TCP 通/TLS 卡的坏 IP」无救（要换 IP 重试属出站层设计变更，
需先拍板）；② 阅读浮层**内层面板**（阅读样式/缓存/字典）仍保留「点遮罩关闭」，本轮只按用户点名的
三个整屏浮层改；③ B1/B2 仍排队。
