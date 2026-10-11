# Agent Changelog · 2026-10-11（第二册：第三十五批 `#399`~`#402`）

> 同日多批按 `-2` 续册（口径见 `backlog.md` §0.2；第一册 = 第三一~三四批）。

## 第三十五批 `#399` / `#400`(部分) / `#401` / `#402` —— Trae 交接

- **`#399` RSS 阅读模式**（用户纠正 10-11：RSS **确有**「卡片→详情→阅读」中间态，「返回详情」不是死按钮）。
  - 根因：订阅源走 `readFirstDirect` → 内部 `openDetail` 会建详情；而关闭走 `closeTopLayer` 的
    `r.chapter && !r.webDoc ⇒ reset()` ⇒ **落回合成详情页**（`ReaderOverlay.vue:1889`）。`webDoc`（单 URL 源）
    已有整关语义，普通 RSS 没有。
  - 修：store 新增 `rssArticle` 标志（`readFirstDirect` 置位；`reset`/`close` 复位）；`closeTopLayer`
    与 `useTool('back')` 对 `rssArticle` 走 `close` ⇒ **卡片→阅读→关闭回列表**。
  - 工具栏按类型精简：RSS 会话隐藏 目录 / 更多 / 换源 / 刷新详情，正文页只留「刷新正文」。
  - 提交 `262de8c`。锁 web **426/426**。★ 待真机复验。
- **`#400` RSS 启动页/登录页 + 18AV（部分）**
  - ✅ **`java.hexDecodeToString` 判据统一**（同一判据写两处漂移）：worker `worker-pool.ts:766` 旧实现
    `try/catch` **静默返回空串**，L1 `js.ts:756 hexStrict` **抛错**。上游 `JsExtensions.kt:721` →
    Hutool `HexUtil.decodeHexStr` → `Base16Codec.toDigit`：空串原样、奇数长度前补 0、**非法 hex 抛
    UtilException**。改 worker 为同语义（`String.raw` 模板内联；注释禁反引号）。提交 `41b7461`。
    锁 `worker-pool.test` **12/12**（含新例）· core **662/662**。
  - ⏳ **剩余**：`startHtml` 启动页 —— 上游 `RssViewModel.kt:82-106` 求值（`@js:`/`<js>`），非空则
    `RssFragment.kt:198-211` **直接进 `ReadRssActivity` 的 WebView（替换列表页，非叠加）**；本引擎
    `engine.ts:19` 标注 UNSUPPORTED、无渲染通路 ⇒ 用户看到空白。登录页加载待查。18AV 报错需用户
    源 JSON 复现（仓库无语料）。
- **`#401` 嗅探列表上限 60→999**：`apps/web/src/utils/html-shell.ts:597` LIVE 桥
  `if(next.length>60) next=next.slice(next.length-60);` 改 999 —— AGE 200+ 集被截断（用户报只出 60 集）。
  提交 `f420678`。
- **`#402` 移除阅读器半透明浮动进度条**：`ReaderOverlay.vue` 删 `.rd-floatbar` 模板 + CSS
  （`.rd-floatbar`/`.rd-fb-*`）+ 死变量 `pageHint` + 3 处过期注释（页眉已覆盖章节/进度）。提交 `f420678`。

## 验证

- core **662/662** · legado **234/234** · rss **92/92** · facade **75/75** · web **426/426**。
- `@yuedu/core` tsc 0 · `@yuedu/web` vue-tsc 0 · `pnpm check:docs` 超标 **0**。
- web dist 已重建；改 core ⇒ server bundle 已重建（补丁 3/3）。
- ⇒ **需重启 3000 / 刷新页面**。
