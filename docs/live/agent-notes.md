# Agent 经验笔记（索引）

> **定位**：原 `memory/MEMORY.md`（2026-11-25 已归档到 [`archive/memory/`](../archive/memory/INDEX.md)）对应的**详细版**；新增长期结论写外部记忆或本目录分册。
> 2026-10-02 由单文件按主题**拆分**（`#213`）—— 拆分前实测 **1.78 万非空白字符**，远超 `docs/README.md`
> 的 live 阈值（目标 3000~4500、容忍 5000）；拆分为**原文搬运、零信息丢失**，本文件只留索引。
> 2026-10-06（`#263`）二次瘦身：三个分册再按主题细分（`notes-probe*` / `notes-conventions-{ui,cover,highlight}` /
> `notes-replace-{…}`），仍是**原文搬运 + 轻压缩**。同日新增 [`notes-desktop.md`](notes-desktop.md)（`#209` 桌面端）。
> 纪律性质总纲见 [`memory.md`](memory.md)；工具/命令/自举见 [`handover-manual.md`](handover-manual.md)。
> ⚠️ 新内容请写进对应分册，**不要再往本索引堆正文**。

## 分册

| 主题 | 文件 | 管什么 |
|---|---|---|
| 协作约定 | [`notes-collab.md`](notes-collab.md) | 编号唯一源 / 不建分支 / 小步提交 / 收尾同步五处 / 阈值口径 / **429 打断规避** / 「已定性·不做」清单 |
| 排查纪律·通用 | [`notes-probe.md`](notes-probe.md) | 探针三个维度 + 通用教训 + **页面片段外置（D8-B）** |
| 排查纪律·UI | [`notes-probe-ui.md`](notes-probe-ui.md) | 浏览器端到端专案：浮层真实鼠标 / 滚动容器 / 断言防空转与对偶 / 端到端四坑 |
| 环境硬约束 | [`notes-env.md`](notes-env.md) | 沙箱拦截清单 / 行尾混用 / 起不了子进程 / 构建保护 / 长驻进程 / 本机特有陷阱 + **批量任务纪律** |
| 项目约定·界面 | [`notes-conventions-ui.md`](notes-conventions-ui.md) | 主题三层 / 发现页三态布局 / 列表项作者来源 / 浮层菜单一二与朝向 |
| 项目约定·封面 | [`notes-conventions-cover.md`](notes-conventions-cover.md) | 封面四条口径 / 竖排排版（`ResizeObserver` 实宽高）/ 四条 `#186` 硬规则 / 字距魔数 |
| 项目约定·阅读 | [`notes-conventions-highlight.md`](notes-conventions-highlight.md) | 高亮样式 vs 全局下划线 / 六种形状 / 两套浮层各关各的 / 删除线走 `background-image` |
| 项目约定·数据 | [`notes-conventions-data.md`](notes-conventions-data.md) | 阅读样式归属 / 书内搜索缓存口径 / 正文偏移坐标系 / 同步策略 / 源分组 / 协议与安全边界 |
| 服务端与源实测 | [`notes-ops.md`](notes-ops.md) | 「假死」真因（同步阻塞）/ GBK 源恒 0 条 / 判「源真坏」三条口径 / 流量护栏 v2 + **服务端不可达与网络失败判定** |
| RSS 正文图片 | [`notes-rss-content-images.md`](notes-rss-content-images.md) | **防盗链（A 类，代理改写）vs 图不在 HTML 里（B 类，JS 运行期生成）** 两类根因 · `decorateRssHtml` + `buildResourceBridge` 两层 · `#348` 真数据（`#imgData` base64 图集） |
| 本地书 | [`notes-local-book.md`](notes-local-book.md) | `#202` txt/epub：四条不变量 / 解析判据 / 已知边界（`#212` / `#217` / `#228`） |
| 净化（替换）·模型 | [`notes-replace.md`](notes-replace.md) | **上游「全局 / 本书」三层生效模型**（`scope` 筛选 / 本书开关 / 手动规则集）· 「起效」的定义 · 三开关 · 易错四点 |
| 净化（替换）·范围 | [`notes-replace-scope.md`](notes-replace-scope.md) | 手动规则集机制 / 设置页 vs 阅读界面两套入口 / 本仓落地对照 / `manualReplaceRuleIds`&`scopeSource` 为何不做 |
| 净化（替换）·JS | [`notes-replace-js.md`](notes-replace-js.md) | `@js:` 替换八个语义要点 · 沙箱 `with(Proxy)` 套 IIFE · `$N` Java 展开 · `\b`/`\B` ICU 折算 |
| **源登录 · `{{}}` 拼值** | [`notes-387-rss-login.md`](notes-387-rss-login.md) | `#387` RSS 登录「要浏览器」通道（`onBrowserOpen`/`__browserUrl`）· `java.get/post` 必须 `followRedirects(false)` · **`{{expr}}` 只在字符串字面量里成立、写在语句位必然非法**（含源侧改法） |
| 桌面端 | [`notes-desktop.md`](notes-desktop.md) | `#209` Electron：托盘 / 全局快捷键双判据 / 文件关联 HKCU / 开机自启 / 偏好落盘 / 自检阶梯 |

## 长期记忆分册（旧 `memory/topics/`，已归档 → [`archive/memory/topics/`](../archive/memory/topics/)）

`00` 铁律与沟通偏好 · `10` 架构/Phase/git · `20` **RULE_PARSE 第一查证点** · `30` 沙箱/worker/java.* 桥 ·
`40` **反爬与鉴权清单**/登录/Cookie · `50` jsdom 泄漏与 DOM 分流 · `60` SQLite/源导入 overlay ·
`80` **缺陷分类法/基线/回归护栏** · `90` 环境坑与命令表。

技能：`legado-source-triage`（源报错诊断 + 已知缺陷类别清单）· `yuedu-ui-probe`（真浏览器探针）·
`yuedu-batch-baseline`（全量基线/源实测）· `legado-entity-contract`（上游实体 → TS 契约）。
