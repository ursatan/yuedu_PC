# 2026-10-07 第 4 段：#333 jsoup 仿真整类重做 + 新批次登记（#333~#342）

## 用户新批次（10 条）登记

实测反馈 9 条 + RSS 交互重构诉求 ⇒ `backlog.md` 新登记 **`#333`~`#342`**（表头推进 `#343`）：

| 编号 | 一句话 |
|---|---|
| `#333` | 次元小镇 `doc.selectFirst is not a function`（jsoup 仿真整类） |
| `#334` | 听友FM 正文直出 404 JSON（站点真 404，引擎把 >=400 当正文下发） |
| `#335` | **RSS 交互重构**（大）：无详情页中间态 / 卡片直达阅读页 / 页内跳转+返回 |
| `#336` | 阅读页内链接禁止跳新标签；`legado://import/bookSource?src=` 唤起导入 |
| `#337` | 首页「继续阅读」封面尺寸不一致 |
| `#338` | 七猫高清 `.video-listing` SELECTOR_MISS |
| `#339` | 麻豆传媒 8.2 正文视频（先验用户是否重启 3000 + 强刷） |
| `#340` | 24凹凸图片（先验环境；本机 `www.24ao.cc` 实测 200） |
| `#341` | lofter 正文空白（#328 曾复测通过） |
| `#342` | 苹果MCS 正文「暂无播放源」 |

## #333 归因：不是「少一个方法」，是模型错了

源脚本（次元小镇 `ruleContent`，2,990 字）实际用到的**六件事**：

```js
var content = doc.selectFirst('.content_left');          // ①
content.select('style,script,.aggd,.myshare').remove();  // ② 子元素批量删
ps.get(i).attr('style') … ps.get(i).remove();            // ③ 按索引精确删
var all = content.getAllElements(); el.ownText();        // ④ 遍历 + 自有文本
img.attr('style', '…'); img.attr('class', 'zoom-img');   // ⑤ attr **设值**
return content.html();                                   // ⑥ 改完再读
```

旧模型 = **字符串快照 + 选择器/索引回写**：`select()` 返回 POJO，`remove()` 拿「选择器+索引」去整篇文档删。
它**跨不过删除后的身份变化**：删一个子节点后父节点 `outerHTML` 变了、兄弟索引平移了 ⇒ ②③④⑥ 全错，
①⑤ 直接没实现。**任何基于字符串/索引的补丁都救不回来** ⇒ 必须引入**节点身份**。

## #333 修法：宿主活节点 + nid（两条路径共用一份）

新增 `packages/core/src/selector/jsoup-dom.ts`（`JsoupDom`）：`parse/select/selectAll/html/text/ownText/attr/setAttr/remove`。
节点身份 = `nid`（WeakMap 复用，节点表 CAP 4096 防长生命周期求值器撑爆）。

- **L1**（`selector/js.ts`）：`makeElementList(dom, descs)` 薄壳，方法全部**实时**读活节点；`makeOrgStub(dom)` 每 eval 一份。
- **worker**（`sandbox/worker-pool.ts`）：DOM 在宿主（jsdom 不可结构化克隆）⇒ worker 只拿 `nid`，每个方法经 RPC 回到**同一个 `JsoupDom`**。
- 兼容：规则桥（`java.getElements`）描述符**没有 nid** ⇒ 退化成旧的「按 html 文本 select」（`#108` 行为不变）。
- `html(id,'outer')` 新增「脱壳」：jsdom 会把片段补成完整文档，仅当**原始输入没有 `<html`** 时剥掉外壳
  （否则既有源的 `return doc` / `doc.html()` 会拿到 `<html><head>…` 包装，属破坏性变更）。

顺带对齐的上游语义（查 `AnalyzeByJSoup.kt:255-262`）：**`@html` = `elements.outerHtml()`**（且先删 script/style）。
第一版探针误用 innerHTML ⇒ `selectFirst('.content_left')` 恒 null、脚本返回「暂无内容」——**假失败**，差点误判成修复无效。

## 验证

- 单测（`jsoup-worker-bridge.test.ts` +4 条，7/7）：`selectFirst`/`body()`、`Elements.remove()` 回写、
  `Element.remove()` **只删这一个**（不是整类）、**真实源形态全链**（selectFirst→批量删→按属性删→ownText 过滤→attr 设值→改后读 html），
  每条都同时断言 **L1 与 worker 结果一致**（防两条路径再漂移）。
- 真数据端到端（`tmp/333-dimtown.mts`）：搜索页 → `https://dimtown.com/126324.html`（57KB）→ 走 `@css:.content_left@html` 再 `@js:`；
  L1 与 worker **均 3446 字且逐字一致**；产出里 `zoom-img`=1（attr 设值生效）、`资源下载/会员下载/60贝壳`=0（付费块已删）、`aggd/myshare`=0。
- 回归：core **550/550** · engine-legado 225 · engine-rss 73 · maccms 40 · facade 68 · server 85 · `pnpm -r typecheck` **8 包全绿**。

## ★ 踩坑（续 4 条）

7. ★★★ **worker 源码在 `String.raw` 模板里 ⇒ 注释里写反引号会截断模板**（`ERROR: Syntax error "3"`）。
   这是本仓**累计第 9 次**犯 —— 症状是 esbuild 报「某行 Unexpected/Syntax error」，**不在你写的那一行**。
8. ★★ **Edit 替换函数时把 `*/` 又抄了一遍** ⇒ 孤儿注释闭合（TS 报 `Unexpected "*"`）。
   改块注释内的函数签名时，只改「签名那一行」，别连注释尾部一起复制。
9. ★★ **站点限流 403 会伪装成「源坏了」**：dimtown 首次 200、连发即 403 ⇒ 探针必须**落盘缓存**抓到的页面，
   否则每次重跑都要再赌一次限流窗口。
10. ★**双栈 DNS 挂死（#332）复现**：同一脚本不带 `NODE_OPTIONS=--no-network-family-autoselection` 时连 403 都拿不到（连接超时）。

## #334：content 链路 HTTP >=400 闸门（听友FM 直出 404 JSON）

**归因**：站点侧文章确实 404（`/albums/9333527206`），但**引擎把错误页当正文下发**才是缺陷 ——
源的 `@js:` 兜底普遍写 `if (!m) return raw;`（听友FM ruleContent 正是）⇒ 整页 404 JSON 直接显示给用户，
而上游（`OkHttpUtils.kt:38`）虽也不抛，但规则取空 ⇒ 用户看到**空白**，不会看到错误页原文。

**修法（整类，只拦正文页）**：
- RSS `fetchText(..., { requireOk })`：`fetchContentPage` 首页传 true ⇒ >=400 抛 `NETWORK`（带状态码 + URL）。
- legado `content()`：`fetchRuleUrl` 后判 `resp.status >= 400` ⇒ 抛 `NETWORK`（`rule: 正文页 HTTP 404`）。
- **不拦**列表/发现/登录（非 2xx body 常被规则继续解析，拦了会把大量「0 条」变成「NETWORK」）；
  追页（nextContentUrl）失败**跳过**、不中断整篇。

**回归锁（4 条，含对偶防空转）**：RSS 404⇒NETWORK / RSS 同链路 200⇒正文（对偶）/ RSS 追页 404⇒只留首页 /
legado 404⇒NETWORK + legado 200⇒正文（对偶）。rss **76**（+3）· legado **227**（+2）· typecheck 绿。
