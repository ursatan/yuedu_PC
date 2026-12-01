# 2026-12-01 · 23 — 音乐播放器：三态毛玻璃对齐 + 列表点选自动收起 + 波形联动

> 用户要求：「小窗态背景改毛玻璃 + 高斯模糊；功能按钮（播放态切换、收藏、倍速点按切换、定时、音量）
> 的风格/图标/交互与标准播放页对齐；播放页和小窗态的播放列表点选切歌后自动关闭；
> 条形态毛玻璃 + 高斯模糊、取色与标准页对齐，其余保持不变；标准页进度条每次进入随机初始高度、
> 相邻竖条联动、整体波浪滚动。不重建 dist、不重启 3000（用临时 dev 端口自查）；不 push、不 amend、
> 不用 git add -A，显式路径 add；收尾跑 pnpm -r typecheck、web 测试、docs-size。」

---

## 1. 小窗态：毛玻璃 + 与播放页同一套功能 dock

`apps/web/src/components/AudioPlayer.vue` 的 `.mp-card`：

- 背景：`backdrop-filter: blur(26px) saturate(1.35)` + 半透明米白底（`rgba(250,246,239,.62)`）；
  内部新增 `.mp-mini-bgwrap`（封面高斯模糊 `blur(30px)`，`overflow:hidden` 裁圆角）+ `.mp-mini-veil`
  （径向白纱 + 米白薄纱），与标准页 `.mp-bg + .mp-veil` 同源；无封面/封面失败退回马卡龙纯色（`.solid`）。
- 删除旧的「音量滑条 / 倍速 select / 定时 select」三行，改为与标准页**完全相同**的 `.mp-dock`：
  播放模式（`cycleRepeat`）、收藏（heart，已在书架则填充）、播放列表、倍速（点击 `cycleRate`，显示 `1×`）、
  定时（复用同一份 `SLEEP_MINUTES / SLEEP_TRACKS` 弹层）、音量（点开竖向滑杆）。
- 图标仍走 `AudioIcon`；按钮圆角、悬停位移、激活色（`--accent-soft`）全部复用 `.mp-tool`；
  顶栏 bar/pin/expand/close 改浅色圆形图标按钮，大播放键改赭色实心（`--accent`）。
- 定时弹层 `mp-card-sleep-pop` 复用标准页选项，锚在卡片底部 dock 上方。

## 2. 播放列表：点选即切歌并自动收起

`apps/web/src/components/AudioPlaylistPanel.vue` 新增 `choose(i)`：先 `a.listOpen = false`，
再 `void a.playAt(i)`；行点击由 `a.playAt(r.i)` 改为 `choose(r.i)`。
标准页整层列表与小窗内嵌列表共用同一组件 ⇒ 两种形态行为一致，无需用户手动关闭。

## 3. 条形态：毛玻璃 + 同源取色，其余不变

`.mp-bar` 改半透明米白 + `backdrop-filter: blur(20px) saturate(1.35)`；
内部 `.mp-bar-glass` 放封面高斯模糊（`blur(22px)`）+ 薄纱；文字/图标切到播放页口径
`--ink / --ink-2 / --accent`；按钮排布、顺序、拖拽/贴边、置顶、关闭均保持原样。

## 4. 标准页进度条：随机初始高度 + 相邻联动 + 波浪滚动

旧实现每根竖条动画时长各自随机（1.5~3.9s）、高度种子固定取书名/曲名 ⇒「伸缩节奏乱 + 每次进入不变」。

- `waveSeed` 在**每次进入标准播放页**（`visible && viewMode==='standard'` 变真）与**换歌**（`index` 变化）时重掷；
- 高度：56 个随机值先做两遍 1-2-1 平滑（相邻竖条高度接近），再叠一条随机相位的低频正弦起伏
  ⇒ 初始形态每次不同，且相邻有黏连感；
- 动画：全部统一 `2.6s` 周期，`animation-delay = -i × 46ms` 均匀递进 ⇒ 波峰整体横向滚动；
- 缩放幅度改为 `scaleY(0.5) → 1`；暂停仍用 `animation-play-state: paused`。

## 5. 自查与回归

临时 dev 端口 `5199`（未动 3000、未重建 dist），无头 Chromium 注入 `window.__pinia` 造一场播放：

- 标准页：56 根竖条、35 种不同高度；第 6 根 `delay=-0.23s`（`-5×0.046`）逐根递进；
  切换 mini→standard 重进后高度序列变化（随机生效）；
- 播放列表：点 `.apl-row` 后 `listOpen === false`（自动收起）；
- 小窗：6 个 `.mp-tool`（模式 / 收藏 / 列表 / 倍速 / 定时 / 音量，title 均正确），
  卡片 `backdrop-filter: blur(26px) saturate(1.35)`；
- 条形态：`backdrop-filter: blur(20px) saturate(1.35)`，文字色 `rgb(36,31,26)`（= 播放页 `--ink`），5 个按钮保持不变。

回归：

- `pnpm --filter @yuedu/web typecheck`：通过（本轮只改 web 包，先作单包确认）；
- `pnpm --filter @yuedu/web test`：745 tests / 745 pass / 0 fail；
- `node scripts/docs-size.mjs`：562 个 .md，超标 0 个。

## 6. 边界

- 不重建 dist、不重启 3000；自查走 dev 5199，结束后已停；
- 提交只显式 add 本轮文件（`AudioPlayer.vue`、`AudioPlaylistPanel.vue`、本 round 文档），
  不触碰工作区里已有的 `apps/web/tests/esc-layer.test.ts` 改动；不 push、不 amend。
