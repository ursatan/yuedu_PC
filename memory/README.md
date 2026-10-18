# `memory/` — 项目级公共记忆（多 Agent 平台共享）

> 2026-10-18 从 `.workbuddy/memory/` 迁到这里（用户要求：作为**公共文件夹**，供多个 Agent 平台
> 交替开发时共享上下文）。git 全程跟踪（`git mv` 保留历史）。

## 结构

| 文件/目录 | 内容 | 谁写 |
|---|---|---|
| `MEMORY.md` | **长期索引**：铁律 · 硬约束 · 高频坑速查 · 架构决策 | 只在「用户偏好/项目约定」变化时更新 |
| `YYYY-MM-DD.md` | **每日工作日志**（append-only，只追加不覆写） | 每次实质性工作后追加一段 |
| `*.bak-*` | 历史备份（保留作史实，不再维护） | — |

## 写入纪律（铁律，源自 `docs/live/memory.md`）

1. **任务过程、批次日志、调试输出不进 `MEMORY.md`** —— 只放长期稳定的约束/偏好/术语/常量。
2. **每日日志 append-only**：用 Edit/追加，不要重写已有段落。
3. **跨项目的用户偏好**（非本仓库）写到用户级 `~/.workbuddy/…-personal/MEMORY.md`，不放这里。
4. **发现新坑先写「症状 + 判据 + 修法」三要素**，避免下个 agent 重新踩。

## 给新 Agent 的第一条命令

```bash
cd /f/yuedu_PC
cat memory/MEMORY.md          # 长期约束与坑速查
tail -50 memory/$(date +%Y-%m-%d).md 2>/dev/null || ls memory/ | tail -5   # 最近做了什么
```

> ⚠️ 完整交接流程见 [`../docs/live/handover/README.md`](../docs/live/handover/README.md)。
