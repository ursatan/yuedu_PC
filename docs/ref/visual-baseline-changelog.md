# 视觉基线变更记录

> **用途**：`apps/web/scripts/visual-baseline.mjs --update` 是**人工动作**——它把当前界面写成新的「真值」。
> 每执行一次都必须在本文件追加一行，否则等于把尺子折断（R36 任务书 §1.3 / §9.2）。
>
> **字段**：日期（UTC+8） / 改了哪些图 / 为什么改 / 谁批准。
> **不许**为了让比对变绿而刷基线：先查「是不是自己改了样式」，再决定要不要更新。

| 日期 | 改动 | 原因 | 批准 |
|---|---|---|---|
| 2026-12-20 | 首次入库 9 张：`shelf` / `discover` / `settings` × `1440x900` / `1024x768` / `768x900` | R36 / B12 建立视觉基线（R34 只落了采集脚本，图未入库）；采集口径与产品代码本轮**零改动** | 用户 · R36 任务书 §1（B12 授权） |

## 复核方式

```bash
node apps/web/scripts/visual-baseline.mjs --compare            # 同机必须 0 差异
node apps/web/scripts/visual-baseline.mjs --compare --tolerance 0.02   # 跨平台宽松档（CI 软门）
```

差异图写在 `tmp/visual-diff/<图名>.png`（红点 = 不同像素，`tmp/` 已在 `.gitignore` 里，不污染 `git status`）。
