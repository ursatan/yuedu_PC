# 2026-12-09 · 主题三阶段落地 + 阅读器章边界提示

## 1. 阅读器：尾章后翻无提示（用户报障）

`nextChapterPastEnd()` 在「已是最后一章」时**静默 return**；而首章前翻那条早就有
`edgeFlash + toast('已是第一页')`。按对称补齐：

```ts
if (r.chapter && r.chapterIdx >= lastIdx) {
  edgeFlash.value = 1; …; toast('已是最后一页', 'info');
}
```

（上游依据：`TextPageFactory.moveToPrev()` 在章边界由 `hasPrev()` 弹 Snackbar「没有上一页」——**明确提示，不静默**。）

## 2. 主题阶段 A：文字色可配 + 对比度提示

- 契约：`UiThemeConfig` 增 **3 个可选字段**（本仓扩展，用户 2026-12-08 已授权）：
  `textColor`（主文字）/ `textColor2`（次要）/ `textColor3`（弱）。**null = 自动**（保持原派生）。
- 派生（`styles/ui-theme.ts`）：给了 `textColor` 就整套以它为准；次要/弱文字缺省按**向底色混合**
  18% / 45% / 55%（任意底色都不会糊成一片）。
- 新增纯函数：`blendColor(from,to,ratio)`、`contrastRatio(fg,bg)`（WCAG 公式）。
- 设置页：颜色区新增「文字 / 次要文字 / 弱文字」三个取色器 + 「自动」按钮，
  并显示 `文字与界面底对比度 X.X:1`；< 4.5:1 标黄提示（**只提示不阻塞**）。

## 3. 主题阶段 B：边框自适应

`--border` 的透明度跟底色亮度走：亮底 **0.10** / 中灰（0.25~0.6）**0.12** / 暗底 **0.07**；
`--border-strong` = 基准 ×2（上限 0.3）。原来固定 0.07/0.14，亮底几乎看不见线。

## 4. 主题阶段 C：阅读器跟随界面主题

- 契约：`GlobalReaderPrefs.readerFollowUiTheme?: boolean`（默认 `false`，不动老观感）；
- 生效：`readerColors` 在该开关打开时改用界面主题的 `--bg-0` / `--text-0` / `--brand`，
  否则仍是原来的独立阅读配色；
- 设置页「外观」新增开关「阅读器配色跟随界面主题」。

> 阶段 C 的其余部分（主题包 tokens 化、与 Legado `themeConfig.json` 互通导入导出）未做，
> 见 `docs/live/notes-theme-system.md` §4。

## 5. 门禁

web typecheck 0 · 用例 **805/805**（新增 4 条主题用例：contrastRatio / blendColor / 自定义文字色 / null 回落）·
core typecheck 0 · 构建 1m17s · `web-dist` 已同步。
