# `#832` 上一章末页：清掉「点了没反应」的静默分支（`#829` 收尾）

> 来源：用户报障「第 5 章首页点翻页胶囊上一页没反应」；本轮 `#829` 已修主路径，
> 调研侧（`docs/ref/2026-11-07-reader-pagination-scroll-comic-research.md` Q1）要求复查
> `prevChapterToEnd()` 前后**残留的静默 `return`**。

## 1. 上游结论（对齐确认）

- 落点 = **上一章最后一页**（`TextPageFactory.prevPage` 取 `prevChapter.lastPage`；
  `ReadBook.moveToPrevChapter(toLast = true)` 把 `durChapterPos` 写成 `lastReadLength`）。
  ⇒ 本仓 `#829` 的落点实现正确，无需改。
- 上游「上一章未排版」直接 `return false`；本仓**故意偏离**为「加载态 + 排队 + 到位后落末页」，
  保留该偏离（不是本轮改的）。
- 上游第 1 章首页再往前 ⇒ Snackbar「没有上一页」；本仓为「左边闪一下 + toast 已是第一页」，
  等价且不静默。

## 2. 本轮改动（`ReaderOverlay.vue` 的 `prevChapterToEnd()`）

| 位置 | 改前 | 改后 |
|-|-|-|
| `chOffset(-1)` 返回 `undefined`（前面全是卷标题、没有可读章） | `toast('已是第一页')`（措辞不准） | `toast('没有上一章')` + 左侧闪一下 |
| 重建失败（`runPagedRebuild()` 两次都返回 false） | **静默 `return`** | `toast('上一章排版失败，请再点一次', 'warn')` |
| 加载完成时 `pagedActive` 已被切走（用户切到滚动模式） | **静默 `return`** | `toast('阅读模式已切换，本次「上一章」翻页已取消', 'info')` |
| 函数头注释 | 只写 `#829` 根因 | 追加 ③ 静默分支清理说明 |

仍保留的 `return`（**故意**，不是漏改）：

- `pendingTailFor !== null`：同一次加载的重复点击 —— 界面上已有「正在加载上一章…」加载态，
  再叠一个 toast 只会吵；请求不会重复发。
- `pendingTailFor !== target || chapterIdx !== target`：用户期间换了章 / 清了排队 ⇒ 这次翻页已被
  更晚的操作取代，反馈会误导。
- `!r.chapter`：阅读器没有当前章（正常进入阅读页不会出现）。

## 3. 验证

- `tmp/probe826-prev.mjs`（CDP 真浏览器 + 合成 6 章）**重跑全 PASS**：
  ① 第 5 章首页 → 第 4 章末页（`28/28`，带规则 `tLoad 2654ms` 场景 + 清规则 `tLoad 38.6ms`）；
  ② 章内 21→20→21；③ 连点两次只退一章；④ 第 1 章首页提示（页码不动）；Vue 错误 0。
- 改动仅影响**两个此前静默的失败分支**；`tmp/probe826-prev.mjs` 不构造「重建失败 / 加载中切模式」，
  ⇒ 这两条 toast **未自动化验证**（如实标注；代码路径可读，`runPagedRebuild` 的 false 由
  `usePagedChapter.rebuild` 返回，`pagedActive` 由 `viewMode` 派生）。

## 4. 门禁

| 项 | 结果 |
|-|-|
| `pnpm --filter web typecheck` | ✅ 0 错 |
| `pnpm --filter web build` | ✅（刷新 3000 预览产物；不重启 3000、不做安装包） |
| `pnpm --filter web test` | ✅ 659/659 |
| `pnpm check:docs` | ✅ 0 超标 |

提交：单独一条（不 push / 不 amend / 不用 `git add -A`）。
