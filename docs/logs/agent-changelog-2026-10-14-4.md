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
