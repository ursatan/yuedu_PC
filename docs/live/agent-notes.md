# Agent 经验笔记（索引）

> **定位**：`.workbuddy/memory/MEMORY.md`（该文件注入上下文中带**大小上限**）对应的**详细版**。
> 2026-10-02 由单文件按主题**拆分**（`#213`）—— 拆分前实测 **1.78 万非空白字符**，远超 `docs/README.md`
> 的 live 阈值（目标 3000~4500、容忍 5000）；拆分为**原文搬运、零信息丢失**，本文件只留索引。
> 纪律性质总纲见 [`memory.md`](memory.md)；工具/命令/自举见 [`handover-manual.md`](handover-manual.md)。
> ⚠️ 新内容请写进对应分册，**不要再往本索引堆正文**。

## 分册

| 主题 | 文件 | 管什么 |
|---|---|---|
| 协作约定 | [`notes-collab.md`](notes-collab.md) | 任务编号唯一源 / 不建分支 / 小步提交 / 收尾必须同步的文档清单与阈值口径 |
| 排查纪律 | [`notes-probe.md`](notes-probe.md) | 探针的三个维度 + 13 条「看起来对、其实在断言无关物」的教训 |
| 环境硬约束 | [`notes-env.md`](notes-env.md) | 沙箱拦截清单 / 行尾混用 / 起不了子进程 / 构建保护 / 长驻进程 + **批量任务纪律** |
| 项目约定·界面 | [`notes-conventions-ui.md`](notes-conventions-ui.md) | 主题三层 / 封面四条硬规则 / 字距魔数 / 发现页三态布局 / 列表项作者来源 |
| 项目约定·数据 | [`notes-conventions-data.md`](notes-conventions-data.md) | 阅读样式归属 / 书内搜索缓存口径 / 正文偏移坐标系 / 同步策略 / 源分组 / 协议与安全边界 |
| 服务端与源实测 | [`notes-ops.md`](notes-ops.md) | 「假死」真因（同步阻塞）/ GBK 源恒 0 条 / 判「源真坏」三条口径 / 流量护栏 v2 限额表 |
| 本地书 | [`notes-local-book.md`](notes-local-book.md) | `#202` txt/epub：四条不变量 / 解析判据 / 已知边界（`#212`） |
| 净化（替换） | [`notes-replace.md`](notes-replace.md) | **上游「全局 / 本书」三层生效模型**（`scope` 筛选 / 本书开关 / 手动规则集）· 「起效」的定义 · 设置页与阅读界面的分工 · 本仓落地对照（`#260`） |

## 长期记忆分册（`.workbuddy/memory/topics/`）

`00` 铁律与沟通偏好 · `10` 架构/Phase/git · `20` **RULE_PARSE 第一查证点** · `30` 沙箱/worker/java.* 桥 ·
`40` **反爬与鉴权清单**/登录/Cookie · `50` jsdom 泄漏与 DOM 分流 · `60` SQLite/源导入 overlay ·
`80` **缺陷分类法/基线/回归护栏** · `90` 环境坑与命令表。

技能：`legado-source-triage`（源报错诊断 + 已知缺陷类别清单）· `yuedu-ui-probe`（真浏览器探针）·
`yuedu-batch-baseline`（全量基线/源实测）· `legado-entity-contract`（上游实体 → TS 契约）。
