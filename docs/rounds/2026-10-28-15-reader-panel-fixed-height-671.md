# `#671` 阅读浮层随内容收缩 ⇒ 目录只露两三章

> 2026-10-28 晚 · 用户截图：正文为空时阅读浮层高度塌成一小条，侧滑目录跟着变矮，只能看到 2~3 章；
> 要求「取消高度自动收缩，默认保持最大高度（92vh）」。

## 根因

`.se-panel` 只有 `max-height: 92vh`，**高度由内容决定**。详情态有 `#590` 的
`.se-mask-detail:not(.rd-view) .se-panel { height: 92vh }` 钉高，**阅读态（`.rd-view`）没有** ——
于是正文少 / 正文为空时面板按内容收缩；`.rd-side`（目录侧栏）是 `position:absolute; inset:0`，
自然跟着变矮。

## 修法

```css
.se-mask.rd-view .se-panel { height: 92vh; }
```

放在 `:not(.rd-view)` 那条之后。最大化 `.se-panel.maxed` 仍是 `height/width:100% !important`，
不受影响；窗口变小时 92vh 仍随视口自适应。

## 验证

- `vue-tsc` 干净；`npm run build` ✓（dist 19:01）。
- 预期：正文为空 / 很短时，浮层仍占 92vh；目录侧栏铺满整高，能滚到全部 162 章。
- 首次构建曾报 `prepareOutDir` 失败（dist 被占用/索引）—— 重跑即成功，不是代码问题。

## 附：为什么只改这一条就够

- 详情态早就钉高了（`#590`），用户看到「矮」的只可能是阅读态；
- 目录侧栏是绝对定位铺满父容器，不需要单独给高度；
- 阅读区内部 `overflow:auto`，钉高不会把长正文挤出去。
