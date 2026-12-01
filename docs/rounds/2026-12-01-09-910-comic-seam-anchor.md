# 2026-12-01 · 09 — #910 漫画连续阅读：消除整章硬切与「夹取当用户滚动」的锚点错补

> 用户真机复测（#909 后，已重启 3000 + Ctrl+F5）仍有三处：
> ① 目录点第 3 章进入，直接向上滚进不了第 2 章；要先向下滚一点再向上才载入，载入时有少量跳跃；
> ② 向下滚，第 3 章标题快接近浮层顶部时跳页，跳到第 3 章某页；
> ③ 拖动滚动条到约 2/3 时突然跳到一张不知道哪里的图，不是顺滑接下一章。
> 要求：定位「整章硬切」与「锚点补偿」的真因，做到「滚到哪停在哪、接缝不跳」，补回归测试。

---

## 1. 真因（两处，互相叠加）

### ① 上翻仍在走整章硬切，且章首没有可滚的上一章

- `comicMaybeAdopt()` 的上翻分支（`comicLastDir <= 0 && scrollTop <= 2`）直接调 `comicChainTo(-1)`：
  `openChapter()` 换章 + `scrollTop = 0`，再 `scrollTop = scrollHeight` —— 这是**整章硬切**。
- `loadComicNeighbor(-1)` 自 `#862` 起被无条件 `return` ⇒ 章首 DOM 上方根本没有上一章。
  用户停在 `scrollTop = 0` 时，滚轮上滑不会产生 `scroll` 事件 ⇒ 什么都不会发生；
  必须先向下滚一点（制造 scroll 事件），再回到顶部才触发硬切。
- 硬切落点 `scrollTop = scrollHeight` 是在**图片还没加载**时量的（占位按默认 2/3 宽高比），
  等真实长图陆续撑开，`scrollHeight` 变大而 `scrollTop` 不动 ⇒ 视口离开章尾，观感就是「少量跳跃」。

### ② 交接补偿把浏览器对 `scrollTop` 的夹取误当成「用户自己滚了」

这是 ②/③ 跳页的直接原因。以「第 3 章 → 第 4 章」为例：

```
换 DOM 前：当前第 3 章 + 拼接的下一章第 4 章，第 4 章分隔条在视口顶部 50px
换 DOM 后：旧当前第 3 章变成 prev，第 4 章变成当前章
```

`comicAdopt()` 用 `userDelta = 换完后 scrollTop - 触发时 scrollTop` 表示「等待期间用户自己滚了多少」。
但 `openChapter()` 是先改 `chapterIdx`、异步取正文再改 `chapter`，且拼接槽位旧实现是在
`await openChapter()` **之后**才换 —— 中间会短暂出现「只剩新章」的 DOM：

- 文档总高度骤减 ⇒ 浏览器把 `scrollTop` 夹到新的 `maxScroll`；
- 这段**夹取量**被 `userDelta` 当成用户滚动，`comicAdoptDelta` 于是把「本该补回去的一整章」
  又减掉一次 ⇒ `scrollTop` 落到旧章中部（②「跳到第 3 章某页」）；
- 拖动滚动条时 `scroll` 事件更稀疏、更容易在夹取后才判方向，所以 ③ 的「2/3 突然跳图」同源。

同理，`comicChunks` 旧实现用 `r.chapterIdx` 当「当前渲染章」：`openChapter` 一进来就把
`chapterIdx` 改掉、而 `r.chapter` 还是旧的 ⇒ 旧章的图被贴上「新章号」，真正的 next 段被去重掉，
高度同样骤减。

## 2. 改动

1. **`comicCurIdx`：区分「已渲染的当前章」与「正在打开的章」**
   - `openChapter()` 是「先改 idx、后改正文」，`comicChunks` 不能再直接信 `r.chapterIdx`；
   - 新增 `comicCurIdx`，只在 `r.chapter` 真正换代时（`watch(() => r.chapter)`，Vue `pre` 阶段、渲染前）
     更新为 `r.chapterIdx`。打开过程中 DOM 保持稳定，不再被去重掉 next 段。
2. **拼接槽位在「换 DOM 的同一拍」内换好**
   - `comicAdoptTarget` 携带 `dir / old / stAtSwap`；
   - `watch(() => r.chapter)` 在渲染前把 `comicPrevCh / comicNextCh` 换好：
     adopt(1) ⇒ `prev = 旧当前`；adopt(-1) ⇒ `next = 旧当前`；
   - 不再有「只剩新章」的中间帧 ⇒ 总高度只在丢弃最上面的旧 prev 时变化一次。
3. **补偿只用「换 DOM 前的真实 scrollTop」**
   - 在 watcher 里（夹取发生前）记录 `stAtSwap`，`userDelta = stAtSwap - stAtTrigger`；
   - 浏览器夹取不再计入用户位移，`afterTop` 本身已包含夹取 ⇒ 补偿量正确。
4. **上翻改为「预取上一章 + 前插 + 锚点补偿 + 交接」，不再整章硬切**
   - `loadComicNeighbor(-1)` 恢复生效：前插上一章，插完按当前章分隔条的前后视口位移补一次 `scrollTop`
     （`comicPrependDelta`），期间关原生滚动锚定，避免双补；
   - 新增 `comicUpAdoptReached()`：上翻时当前章分隔条进入视口 40% 以下（上一章已占多数）才交接；
   - 章首 `scrollTop = 0` 仍上滑时：滚轮事件触发 `loadComicNeighbor(-1)`；上一章已在 DOM 则直接 `comicAdopt(-1)`；
   - `comicMaybeAdopt()` 删除 `comicChainTo(-1)`（硬切只保留给「关闭拼接」开关）。
5. **接近章首/章末的预取**：向下 1 屏补下一章不变；向上在 `scrollTop <= 2` 且方向向上时补上一章。
6. **样式/文案**：不改用户可见开关；注释与轮次文档同步。

## 3. 回归锁

`apps/web/tests/comic-seam-anchor-910.test.ts`：

- ★ 夹取不得被当作用户滚动：用第 3→4 章真实数值模拟 `stAtTrigger / stAtSwap / maxScroll 夹取`，
  证明用 `stAtSwap` 得到的补偿让分隔条回到 50px；把夹取量误当 `userDelta` 会落到旧章中部；
- `comicUpAdoptReached`：<40% 不交接、≥40% 交接；非法输入 false；
- `comicPrependDelta`：前插后锚点位移 = 上一章高度；<1px 不动；非法输入 null。

## 4. 检查（本地已跑）

- `pnpm -r typecheck`：10/10 workspace 通过。
- `pnpm --filter @yuedu/web test`：**744 pass / 0 fail**（含新增 `comic-seam-anchor-910` 5 条，
  以及 `comic-scroll-anchor-907`、`comic-bottom-handoff-909`）。
- `node scripts/docs-size.mjs`：550 个 `.md`，超标 0。
- `pnpm --filter @yuedu/web build`：成功，`dist/assets/index-dJYHnEmd.js` / `index-Br8NofJa.css`；
  当前 3000 的 `index.html` 已引用新 hash（用户自重启 3000 后 Ctrl+F5 即可）。

> 备注：本次构建时工作区里还有**其它会话**未提交的音频播放器改动（`AudioPlayer.vue` 等），
> 本轮提交按显式路径只带漫画四处文件，不含它们；若重启后音频区异常，归因到对应会话。
