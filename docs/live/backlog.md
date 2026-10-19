# Backlog 挂账任务清单（**编号唯一源**）

> ★ **未完成事项的唯一编号源**（报编号即可：`做 #209`）；其它 live 文档只放指针。
>
> **下一个可用号 = `#527`**（`#308`~`#526` 已登记；`#492`~`#494` 随 10-17 21:54 回滚作废，号已消耗不复用）· **下一个可用决断号 = `D15`**。
>
> ★ 口径容忍 5000；原文见 [done-index](../archive/backlog-done-index.md)。

---

## 0. 怎么用

### 0.1 编号规则

| 形式       | 指什么            | 规则                                           |
|-|-|-|
| `#141` 起 | **任务**         | 单调递增、**永不复用**；`#66`~`#140` 已冻结 |
| `D1` 起   | **待用户拍板的决断**   | ★ 只装「用户拍板」；我自定口径记普通任务编号            |
| `类BP` 起  | **缺陷类别**（不是任务） | 判据/探针见技能 `legado-source-triage`             |

`#129` 这类旧标签 = 历史工单，不是待办。

### 0.2 工作流约定（**全文 [`notes-collab.md`](notes-collab.md)**）

完成即三步归档（project-status ⇒ done-index ⇒ logs），写明回主线编号。

> ★ 长度纪律：一行 ≤ ~120 字；护栏 `pnpm check:docs`。

---

## 1. 当前主线

**Phase 1~8 + `#263` + `#299` 全部交付**；拍板顺序见 §8。

---

## 2. 主线 · Phase 1 → Phase 8

> ★ **Phase 1~8 全部交付**（10-06 走完）；已交付明细见 [done-index](../archive/backlog-done-index.md) 与 project-status。

> 引擎字段缺口 ⇒ 看 [`capability-inventory.md`](capability-inventory.md)（含 `pnpm check:caps`）。

---

## 3. 引擎 / 归因（长期共线，按**缺陷类别**修）

> 已交付：`#151` gatekeeper PoW · `#379` bzmanga CDN · `#380` worker 规则桥 · `#381` rss jsLib · `#382`/`#383` `@js:` 扫描 · `#384` 302 剥 Cookie · `#386` 封面域 ⇒ done-index §G/§N。


---

## 4. 工程 / 交付 / 合规

**本段无待办**（`#216`/`#263` 已归档）。

---

## 5. 支线（用户 Add · 源实测 / Web 体验修正）

> **规则**：做完即按 §0.2 归档（写回主线编号）。★ 原文见 done-index。**只留进行中/待办。**

| 编号 | 任务 | 状态 |
|-|-|-|
| **`#473`** | V6 未闭环（含 `Packages.`/`JavaImporter` 脚本强留 L1） | 🔁 **并入 `#523`**：实测 29 源（JavaImporter 13 · org.jsoup 10 · StrResponse 4 · okhttp3 4 · Bitmap 4），worker 硬桥补齐后自然收口 |
| **`#477`** | TTY 之外仍周期卡 5~70s | 🔄 取证已到（`#497`）：stall 272 次/4 天 · category 占 74% ⇒ 主因 = L1 同步阻塞家族；修复已随 P0 落地，待连续 3 天观察 |
| **`#487`** | worker 求值 IPC 优化（并入原 `#480` 的 <2s 目标） | ⏳ **可选（降级）**：目录 CPU 2.75s/712 章（≈1.93ms/次，其中 IPC ~0.95ms）；优化到 0.3ms ⇒ 目录 -0.9s（-35%）。但真实 detail 6.37s 主要是站点 PoW ⇒ 体感收益 ~15%，排在 P2 之后 |
| **`#498`~`#521`** | P0/P1 + 缺陷修复共 24 项 | ✅ **全部完成（10-18~19）**：stall 埋点 · L1 worker 化 · 发现页缓存 · 反检测 · 拓扑 context 化（-67% 内存）· 凭证持久化 · 落盘修复 · 七猫正文 · 搜索页 5 缺陷 · 详情分阶段（首屏 0.29s）· 回看 403 · 标签页泄漏 · 未入书架清缓存 · 源医生离线诊断。逐项见 `logs/agent-changelog-2026-10-18*.md` / `-19*.md` |
| **`#522`** | **P0-1b 能力补齐**（`Packages.org.jsoup` 两侧都缺 · 10 源） | ⬜ 待办：宿主已有 jsdom 解析层 ⇒ 暴露 Jsoup 语义（parse/select/text/attr）；连带 `StrResponse`（4 源）与 `javax.crypto` 包级。★ 旧记「锁 L1 4 源」是**路径口径**，全量 **29 源**（JavaImporter 13 · org.jsoup 10 · StrResponse 4 · okhttp3 4 · Bitmap 4） |
| **`#523`** | **worker 侧 `JavaImporter` + `document`** | ⬜ 待办：宿主已实现、worker 无 ⇒ 13 源仍留 L1（主线程同步）。worker eval 非严格模式，`with`+`importPackage` 可做；解析层与 `#522` 共用 |
| **`#524`** | **P2 调研报告（三项目）** | ✅ 完成（10-19）：A `legado-book-source-skill` 价值最高（`js-api.md` 可转能力对照、`troubleshoot.md` 可转失败分类）；B `legado-source-generator` 可借鉴列表交集算法与搜索捕获；C IMA 本次工具未暴露需重连。见 `ref/p2-research-2026-10-19.md` |
| **`#525`** | **context 化改默认（观察 2 天）** | ⏳ 待办（10-21）：保持现状再观察 2 天；无异常 ⇒ 默认改为开（`browserContextEnabled()` 缺省 true，设置页仍可关） |
| **`#526`** | **P0-1b 硬桥 + P1-1b 指纹第二层** | ✅ 完成（10-19）：worker 侧 `JavaImporter`（with 作用域，`String` 改 new/无 new 均可）+ `Bitmap/Canvas`（**不重写**：句柄 + `rpc('bitmap')` 回宿主同一份 `android-graphics`）；路由按 `importPackage` 命名空间逐个放行（带 unsafe 硬否决 + deny 名单只在 `with` 正文判），`YUEDU_WORKER_HARDBRIDGE=0` 回退 ⇒ 语料翻转 4 源（茄子/七猫3.9.61/星空/禁漫天堂）。· P1-1b = `Page.addScriptToEvaluateOnNewDocument` 补 `plugins/mimeTypes/languages/window.chrome`（**只补缺失项**），`YUEDU_STEALTH=0` 关 ⇒ 实测 `languages` 1→4、其余不动。明细 `logs/agent-changelog-2026-10-19-7.md`。⚠️ 需重打 bundle + 重启才生效 |
| **`#496`** | 后台任务撞 WAF 不弹有头：`external.background` 透传 + `ShelfUpdater` 标 background | ✅ 完成（ce68233）；**待真机确证**（书架含 CF 站书时看「后台任务撞 WAF ⇒ 跳过」日志） |
> ✅ 已归档：`#469` 四季书屋登录语义 · `#470` 枫叶代理流式+点歌（真根因 `#470c`）· `#471` 听友M ChaCha20 · `#474` `Packages.org` · `#463`/`#464`/`#467`（§AZ）；**10-17~10-18 移 §BC**：`#468`/`#475`/`#478`/`#484`/`#485`/`#486`/`#488`/`#489`/`#490` · `#492`~`#497`。更早见 done-index §M / §AF~§AY。

---

## 6. 待用户拍板（`D` 系列）

> ✅ 已归档：`#469` 四季书屋登录 · `#470` 枫叶流式+点歌 · `#471` 听友M ChaCha20 · `#474` `Packages.org` · `#463②` · `#464`~`#476` ⇒ 原文见 done-index。
|-|-|-|
| **`D1`~`D9`** | **全部结案**：`D5`~`D7`=B/A/A · `D8`=B · `D9`=A · `D1`~`D4` 结案 | ✅ |
| **`D12`** | 过期证书源要不要开「按源忽略 TLS 校验」（`#428`）⇒ 拍板 **A**：加按源开关 | ✅ |
| **`D13`** | ~~桌面端 Chromium 常驻会话语义~~ | ✅ **结案（10-19）**：常驻会话（pinned/TTL/touch）已具备；partition 复用 = `#514` context 化；cookie 归属 = `#515` 凭证持久化 + 源 CookieJar。仅「跳转拦截」未做 ⇒ 并入 `#465`（P3） |
| **`D14`** | ~~播放器线路嗅探口径~~ | ✅ **结案（10-19）**：按当前嗅探实现（只列当前线路 + dock 写明），有需求再提 |

---

## 7. 已定性 · **不做**

> ★ 5 条判据见 [`notes-collab.md`](notes-collab.md) §「已定性 · 不做」（发起前必看）。

---

## 8. 下一批顺序

→ **P0 / P1 ✅（10-18~19）**：`#499`~`#506`（stall 埋点 · L1 worker 化 · 发现页缓存 · 反检测）+ `#514`/`#515`（拓扑 context + 凭证 · 设置页开关）+ **`#526`（10-19 收尾：worker 硬桥 `JavaImporter`/`Bitmap` · P1-1b 指纹第二层）**。
→ **P0/P1 残余观察项**：`#477`（连续 3 天 0 stall，`10-21` 结案）·`#496`（待真机确证）·`#487`（降级可选，`#480` 已并入）·`#525`（`10-21` 评估 context 改默认）。**okhttp3（2~4 源）按用户判断保持挂账**，随 P2-a 一起排。
→ **P2 源医生（在办）四刀**：a 能力补齐（`#522` org.jsoup/StrResponse）→ b worker 硬桥（`#523` JavaImporter/document）→ c 规则模板补丁（`#521` 的 28 个语法错）→ d LLM 兜底（**待拍板 LLM 通道**）。调研见 `ref/p2-research-2026-10-19.md`。
> ★ **Trae 交接回来（10-16 已验收）**：`#464`~`#476` ⇒ done-index §AY~§AZ。
> ★ **10-17 21:54 用户回滚**：13:30 后 4 提交（含 `#491` P1-a）进备份分支 `backup-before-rollback-2110`；教训 = 架构级重构先给「开关+对照数据」。
> ★ **10-18 `#497` 方向评估落档**：P0 性能整类修复 → P1 拓扑+反检测+凭证 → P2 AI 源医生 → P3 站点定制层；**结论：不重写**；详见 `docs/ref/direction-eval-2026-10-18.md`。

---

## 9. 已归档索引

> 查历史编号 → [done-index](../archive/backlog-done-index.md)。
> ★ **logs 命名**（用户 10-04 拍板）= `agent-changelog-<日期>.md`；旧 `202609`~`202612` **原样不动**，只追加。
