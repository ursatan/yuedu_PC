# 变更日志 · 2026-10-13（续 2）

> 前序见 [`agent-changelog-2026-10-13.md`](agent-changelog-2026-10-13.md)（第四十四~四十九批，已满 8000 上限）。

## 第五十批（`#439`，用户复测三条不满 + 一条授权）

**① 千白羽小说站整页 `����` —— 真因是代码缺陷，不是「服务端没重启」**
用户确认「多次重启 + 已重打 web dist/server-bundle/prepare-dist，问题依旧」。复查链路：`/api/proxy` 取的是**原始字节**
（`responseType:'arraybuffer'`，为图片解密 / `ty=hex` / HLS 重写服务）⇒ core 里「按 charset 解码」的**文本分支根本不执行**；
而 `#435` 的 HTML 文档修补写成 `buf.toString('utf8')` ⇒ **GBK 字节被按 UTF-8 解**（每个汉字变 U+FFFD `�`），
再 `Buffer.from(str,'utf8')` 回写 ⇒ 不可逆；`#437` 又把 `content-type` 改写成 `charset=utf-8` ⇒ 客户端放心按 UTF-8 解。
真站实测：`content-type: text/html`（**无 charset**）+ `<meta http-equiv="Content-Type" content="text/html; charset=gbk">`；
旧路径 `ǧ�����С˵վ`、新路径 `千白羽的小说站_书友最值得收藏的网络小说阅读网` ✓。
修：新增 core `net/charset.ts`（`detectResponseCharset`/`decodeBytes`/`decodeText` = **唯一实现**；`net/index.ts` 文本分支改为调用它）；
`/api/proxy` 文本类响应**先按上游字符集解码**（① `&cs=` ② 头 ③ `<meta charset>` ④ utf-8），再做字符串处理，最后统一 UTF-8 回传。
`&cs=` 也从「文档说会解、实际没解」变成**真会解**。锁 5 条（`packages/core/src/__tests__/charset.test.ts`）。

**② 影视聚合：把 `alternatives` 提升为可点选集**
`#438` 已把 `vod_play_url`（`集名$直链#…`）拆成候选（`media.url`=第1集、`alternatives`=第2…N集），但前端只当**兜底播放链**。
修：`ReaderOverlay.openSniffPlayer` 在**单章会话**（`chapters.length ≤ 1` ∧ 备选与主候选**同 origin**）时，
把备选提升为可点选集（第1集…第N集）。判据刻意排除多章会话 ⇒ AGE「当前 tab 多集」、书源类「目录即选集」**一行未改**。
用户 ASK「为什么有时多集、有时单集」：多集=**LIVE 观察桥**（DOM 里真有集元素/媒体元素）；单集=**静态快照**
（页面把集列表放在 JS 里，DOM 上没有 URL 属性 —— MacCMS 播放页的集按钮只有 `data-index`）。

**③ 91吃瓜封面（用户本次授权改源）**
封面由页内 JS 设置（`loadBannerDirect('https://pic.hdhwqx.cn/…')`），`.blog-background` **没有 style** ⇒ 原
`ruleImage = .blog-background@style##url(…)##$1` 恒空。改源（`data/imported-sources.json`，备份 `.bak7`）：
`ruleImage = .post-card script@text##loadBannerDirect[\s\S]*?(['"])(https?:[^'"]+)\1[\s\S]*##$2` —— 真站实测取出封面 URL ✓。
踩坑：模式里出现 `\(`、`'…'` 会让 `##` 的边界扫描器（`splitClean` 的括号/引号感知）误判 ⇒ 改用 `(['"])…\1` 形态。

**④ 撤销 `html.` 非标准前缀（用户拍板）**
`html.//blockquote/…` 不是规则模式（上游 jsoup 简写只有 children/class/tag/id/text）⇒ 撤销 `#438` 加的别名兼容（`detectMode` 复原）。
带标签的正文须走 **CSS `@html`**（实测 `.post-content@html` 出 14489 字含标签）。
另答两点：`//…@html` **不是**上游写法（语料 0 例），本仓 XPath 后端会 `XPathException: Unparsed tokens: @ html`；
「正文不带标签」**不是净化** —— XPath 列表型默认只取**文本**（`getResultLast` 的 `text` 语义）。

## 基线（第五十批后）

core **706**（+5：`#439` 字符集）· engine-rss **119** · apps/server **126** · apps/web **485** · facade 76 ·
engine-legado 236 · engine-maccms 40。`tsc`/`vue-tsc` 零错误。
改 core/engine-rss/server/web + **源侧一处（`imported-sources.json`，备份 `.bak7`）** ⇒ **已重打 web dist + server bundle + prepare-dist，需重启 3000**。
