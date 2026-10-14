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

**待用户确认的口径**：同站是**默认**判据（不区分 URL 模式）；若你要更精确（只让源声明的那些 URL 走
源规则），那属于 `D13`（真 WebView 常驻会话里跑源自己的 `shouldOverrideUrlLoading`）。

## 基线（第五十九批后）
core 714 · engine-rss 119 · apps/server 126（`login-window.test.ts` 真 Chromium 抖动例）· **apps/web 510**（+4）·
facade 78 · engine-legado 236 · engine-maccms 40 · `tsc`/`vue-tsc` 零错误。
本轮**只改 web** ⇒ **已重打 web dist + portable.exe**；内核无改动 ⇒ server bundle 无需重打、**无需重启 3000**。
