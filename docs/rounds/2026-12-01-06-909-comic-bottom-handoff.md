# 2026-12-01 · 06 — #909 漫画连续阅读交接改为「触底接续」（对齐书籍无限滚动）

> 用户原话：「目前阅读当前章，滚动到大概只到高度的 2/3 位置就开始了进入了下一章，
> 不是滚动到底部时才顺滑进入下一章？和书籍阅读的无限滚动差不多？」
> 要求：先占号落轮次文件再动代码；改成底部触发、接缝不跳不闪；补回归测试锁住「滚到底部才接续」；
> 收尾跑 typecheck / 测试 / docs-size，重建 web dist 并让 3000 加载新产物（重启 3000 前先问）。

---

## 1. 根因

漫画滚动交接有两条通路，`comicMerge` 开关决定走哪条：

| 通路 | 条件 | 触发点 |
|---|---|---|
| 三章拼接（`comicAdopt`） | `comicMerge = 开` | 下一章分隔条进入视口顶部 120px 内（**真·触底**） |
| Legado 式连滚（`comicChainTo`） | `comicMerge = 关`（**原默认**） | `scrollHeight - (st + vh) < vh * 1.2` |

问题出在第二条，也是用户当前默认走的一条：

- `1.2` 屏提前量的判据是「**距底不足 1.2 个视口**」。对一章只有约 3~3.6 屏高的长图，
  这等价于「正文刚滚过 2/3 左右」就命中 —— 与用户实测的「2/3 就进下一章」完全吻合；
- `comicChainTo` 命中后直接 `openChapter()` + `scrollTop = 0`，是**整章硬切**，
  所以「提前进入 + 跳一下」，既不是底部、也不顺滑。

拼接通路（`comicAdopt`）本身是「触底才交接 + 锚点一次性补偿」（`#907` 的
`comic-scroll-anchor.ts`），手感与书籍无限滚动一致；但 `#862` 因交界回跳把它默认关掉了，
`#907` 修好补偿数学后没有恢复默认。

## 2. 改动

1. **触底判据抽成纯函数**（`comic-scroll-anchor.ts`）：
   - `comicNearBottom(st, sh, vh, screens = 0)`：默认「真·触底」（±2px）；传 `screens` 时是
     「距底不足 N 屏」的预取窗口。
   - `comicSeamReached(nextTopRel, vh)`：下一章分隔条进入视口顶部 120px（≤ 25% 视口）才交接。
   - 连滚通路改用 `comicNearBottom(...)`（**底部触发**，不再 1.2 屏提前）。
   - 拼接通路的交接判据改用 `comicSeamReached(...)`（原 120px 口径不变，便于回归锁）。
2. **默认恢复拼接（顺滑接续）**：`loadComicMerge()` 无值时默认 **开**。
   理由：`#907` 已修好锚点补偿与去重，且用户明确要「和书籍无限滚动同一手感」。
   仍在样式面板保留开关，关掉即回「触底硬切」的连滚通路。
3. **接近底部才预取下一章**：拼接通路在 `comicNearBottom(..., 1 屏)` 且尚无下一章时补拉邻章，
   与书籍 `INF_BOTTOM_SCREENS = 1` 同口径（原来只在开章/交接后拉一次）。
4. 样式面板文案同步：漫画拼接邻章「默认开启」。

## 3. 回归锁

`apps/web/tests/comic-bottom-handoff-909.test.ts`：

- 一章 3.4 屏高的长图，滚到 2/3 位置时 `comicNearBottom` 必须 **false**
  （旧 `1.2` 屏口径在此为 true —— 锁住「2/3 提前触发」这个 bug）；
- 同一章滚到底（remaining ≤ 2px）必须 **true**；
- `comicSeamReached`：2/3 位置分隔条在视口下方 1 屏 ⇒ false；到顶（≤120px）⇒ true；
- 非法输入一律 false。

## 4. 检查

- `pnpm -r typecheck` ✅（10 个 workspace 全过）
- `pnpm --filter @yuedu/web test` ✅ 739 pass / 0 fail（含新用例 5 条 + `#907` 原 5 条）
- `node scripts/docs-size.mjs` ✅ 546 个 .md，超标 0
- `pnpm --filter @yuedu/web build` ✅ 产出 `assets/index-DCdESKdF.js`
- `GET http://localhost:3000/` 返回 200 且 `index.html` 已引用新 hash `index-DCdESKdF.js`
  ⇒ 运行中的 3000 读盘即生效，**未重启**（浏览器刷新即可加载新产物）。
