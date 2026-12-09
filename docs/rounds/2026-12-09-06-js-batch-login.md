# 2026-12-09 · JS 源收尾：批量正文 + 脚本登录（`#979`）

## 1. `getContentBatch`（批量正文）

新增动作 `contentBatch`，协议对齐上游 `BatchContentContext`：

```js
function getContentBatch(chapters, book) {
  for (const c of chapters) java.cacheContent(c.url, "正文…");   // 逐章回存
}
```

- 引擎把 `javaExtra.cacheContent` 注入脚本环境，按**章节 url**（也接受章节对象）收集；
  传空正文视为未回存（与「空串=失败」同口径）；
- 匹配刻意**不接受数字下标**：上游注明了「下标」与 `chapter.index` 无法区分，认错会静默写错章；
- 没声明该函数 ⇒ `UNSUPPORTED_ACTION`（调用方退回逐章）；
- 结果 `UnifiedContentBatch { chapters: [{url,title?,paragraphs}] }`，正文按空行切段；
- 服务端 `POST /api/sources/:id/content-batch`（非 JS 源返回 501）。

## 2. `login*`（脚本登录）

- 声明 `login()` 的 JS 源 ⇒ 服务端直接跑：`primeSourceState → primeJsLib → makeEnv → login()`
  ⇒ `{ok:true, action:'server', toasts}`；脚本抛错 ⇒ `ok:false` + `message`（原话透出）；
- 声明 `loginUi`（动态登录界面）但没 `login()` ⇒ 返回 `action:'form'` +
  「该 JS 源使用动态登录界面（loginUi），暂不支持」——**不假装成功**；
- 两者都没有 ⇒ `action:'none'`。

> 「动态登录界面」那套（`loginUi(state)` / `loginAction(action,state,form)`，上游 `LoginUiV2`）
> 需要**有状态会话**（state 往返、多步表单、按钮动作），本轮不做，已在返回里如实标注。

## 3. 门禁

engine-legado **343/343**（js-source-engine 19/19，新增批量正文 3 条 + 登录 3 条）· server **374/374** ·
全仓 typecheck 0 · bundle 已重建。

## 4. `#979` 状态

| 能力 | 状态 |
|---|---|
| `search` / `getChapters` / `getContent` | ✅ |
| `getBookInfo` / `explore`（含 `config` 兜底解析） | ✅ |
| 段评 `getReviewSummary` / `getReviewDetail` / `getReviewReplies` | ✅ |
| `getContentBatch` | ✅（引擎 + API） |
| `login()` | ✅；`loginUi` 动态界面 ⬜ |
| 真实 JS 源网络级回归 | ⬜ 需用户提供 `mainJs` 源 |
