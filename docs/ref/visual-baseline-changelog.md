# 视觉基线变更记录

> **用途**：`apps/web/scripts/visual-baseline.mjs --update` 是**人工动作**——它把当前界面写成新的「真值」。
> 每执行一次都必须在本文件追加一行，否则等于把尺子折断（R36 任务书 §1.3 / §9.2）。
>
> **字段**：日期（UTC+8） / 改了哪些图 / 为什么改 / 谁批准。
> **不许**为了让比对变绿而刷基线：先查「是不是自己改了样式」，再决定要不要更新。

| 日期 | 改动 | 原因 | 批准 |
|---|---|---|---|
| 2026-12-20 | 首次入库 9 张：`shelf` / `discover` / `settings` × `1440x900` / `1024x768` / `768x900` | R36 / B12 建立视觉基线（R34 只落了采集脚本，图未入库）；采集口径与产品代码本轮**零改动** | 用户 · R36 任务书 §1（B12 授权） |
| 2026-12-20 | 重采 9 张（同 3 页 × 3 视口） | R38 / B8-2 + P2-03 + P2-06：对比度 72→0（弱文字/实心底换语义令牌）、21 处假按钮换真按钮、设置页 `≤900px` 分区条改 4 列网格（768×900 下 `settings` 变化 13.65%，其余 8 张 ≤1.8%）。首采后侧栏「服务在线」状态点在 45 px 内闪变一次，稳定后复采并连跑两次 `--compare` 均为 0 差异 | 用户 · R38 任务书 §1（Task 1/2/3） |
| 2026-12-21 | 重采 9 张（同 3 页 × 3 视口；`--settle 1500`） | R49/R50 品牌与标题栏改动：侧栏标「阅」→「悦」标、「阅读 YueDu」→「悦读 YueDu」（3 页全部变）；首页统计卡（影院源合并 MacCMS/TVBox）；三处浮层标题栏控件统一高度（shelf/discover 不含浮层，但侧栏品牌使其变化）。采集器由 **本机 Edge（Chromium 同内核）** 执行（`--chrome "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"`）；768×900 在默认 `--settle 400` 下会截到未绘制的黑屏 ⇒ 用 `--settle 1500` 采集，复跑 `--compare --settle 1500` **9/9 same（0 差异）** | 用户 2026-12-21（明确指示用本机 Edge 复跑） |

## 复核方式

```bash
node apps/web/scripts/visual-baseline.mjs --compare            # 同机必须 0 差异
node apps/web/scripts/visual-baseline.mjs --compare --tolerance 0.02   # 跨平台宽松档（CI 软门）
```

差异图写在 `tmp/visual-diff/<图名>.png`（红点 = 不同像素，`tmp/` 已在 `.gitignore` 里，不污染 `git status`）。
