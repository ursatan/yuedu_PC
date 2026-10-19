# 2026-10-19（`#527` 开源阅读助手材料实读 + P2 报告补充）

> 用户口径：「『开源阅读助手』相关文档已放入 `F:\yuedu_PC\others\开源阅读助手`，进行调研，补充现有调研报告；
> 依据调研报告看是否对 P2 进行修正。」（新接手账号首轮：先做 `agent-handover.md` §2.1 残留检查 → §2.2 环境检查。）

---

## 0. 接手体检（`agent-handover.md` §2）

- **§2.1 残留**：`git stash` 空；未提交仅 **12 文件 = 运行时数据**（`book-482` 语料重排 + `skills` 迁移标记），
  **非半成品代码** ⇒ 上一个账号**收尾在提交点**。★ 用户指示：这 12 文件**按历史动作处理、不提交**。
- **§2.2 环境**：Node `v22.23.2` ✓ · `:3000` 健康 `HTTP 200` ✓ · `pnpm -r typecheck` **7 包全 Done / 零报错** ✓。
- 仓库已推进到 **`#526`**（10-19），主线 = **P2「源医生」四刀**（此前本会话在 `#477`）。

---

## 1. `#527`：实读「开源阅读助手」并补报告

**材料位置**：`others/开源阅读助手/assets/`（原 IMA 连接器本次仍不可检索 ⇒ 以落盘原文为准）。

**是什么**：一个 **基于 LangChain + LangGraph 的「书源开发辅助智能体」**（非代码库）。
自带知识库 **167 文件 / 24.93MB**；三模式（知识问答 / 完整生成 / 调试优化）+ 五阶段 SOP + 声明 23 工具 + 输出前自检清单。

**补报告**：`docs/ref/p2-research-2026-10-19.md`
- §二.C 由「本次不可访问」**重写为实读结论**（可复用的三类素材 + 不能复用的边界）；
- §三 追加 **「2026-10-19 补充」**（P2 修正表 + 门禁解除）。

**可复用（价值：高）**：

| 面 | 来源文件 | 用途 |
|---|---|---|
| **P2-c 规则 lint** | `书源规则：从入门到入土.md` + `书源输出模板_严格模式.md` + `长记忆系统` | 语法坑 + 严格模式必填 → 可执行校验表 |
| **P2-a 能力清单** | `方法-JS扩展类.md` / `方法-加密解密.md` / `方法-登录检查JS.md`(=AnalyzeUrl) | `java.*` + `Packages.*` + `*Await` 全清单 → 扩 `pnpm check:caps` |
| **P2-d 提示词骨架** | `智能体自我认知.md` / `智能体输出格式优化指南.md` | 五阶段 SOP + 自检清单 + 分段防截断 |
| **补丁模板** | `真实书源高级功能分析.md` / `真实书源模板库.txt` | `||` 备选 / `data-original` / `@ownText` / LZString / 多 tab 合并 |

**边界**：它是「从零写新源」导向，**无诊断闭环**（我们 P2 的骨架）；知识库多副本重复；`驯兽师` 是 SillyTavern 人格卡（`chara_card_v3`），与工程化无关。

## 2. P2 修正结论（结构不变）

| 刀 | 修正 | 依据 |
|---|---|---|
| **P2-c** | 「修 28 语法错」→ **「可执行规则 lint 表」**（28 条为首批样本） | 报告 §二.C.1 |
| **P2-a** | 覆盖校验从硬编码 4 项 → **全 API 清单**并进 `pnpm check:caps` | 报告 §二.C.2 |
| **P2-b** | 不变（`#523` worker `JavaImporter`+`document`） | — |
| **P2-d** | 提示词骨架已有来源；**LLM 通道仍待用户拍板** | 报告 §二.C.3 |

**门禁**：`roadmap-2026-10-18.md` §P2 的「⏸ 等 IMA 调研完成」**已解除** ⇒ **P2-a~c 具备开工条件**。

## 3. 涉及文件

- 改：`docs/ref/p2-research-2026-10-19.md`（§二.C 重写 + §三 补充）· `docs/ref/roadmap-2026-10-18.md`（P2 门禁行）· `docs/live/backlog.md`（`#527` 登记 + 门禁注 + 下一号 `#528`）。
- 未提交：12 个运行期文件**保持现状**（用户指示）。

---

## `#522` P2-a 能力补齐（10-19）

> 用户口径：「从 P2-a 开工；P2-d 的 LLM 通道先搁置」。

### 侦察（先读源码，不猜）

- `#522` 分类脚本 `.tmp-522/l1-reason.mts` 实跑：**仍锁 L1 = 22 源**（JavaImporter 7 · org.jsoup 10 · StrResponse 4 · Bitmap 1）。
- **报告「两侧都没有实现」不准确**：宿主早有 `makeOrgStub`+`JsoupDom`，worker 早有 `__ORG_NS`+`__yueduJsoup`（同 `#333`）。
  真缺口 = ① 路由前缀表缺 `org.jsoup.*` / `io.legado…StrResponse`（⇒ 白锁 L1，正是 `#477` 主线程阻塞家族）；② 少数真实 API 缺口。
- 语料 API 面枚举（`imported-sources.json` + `book-482`）：`Jsoup.parse`(175) · `Jsoup`(6) · `nodes.Document/Element`(3/3，**纯类型引用，无 `new`**) ·
  `parser.Parser.unescapeEntities`(7，**真实调用**) · `select.Elements`(1，`new Elements()`) · `Jsoup.connect`(2) · `parseBodyFragment`(1) · `Connection.Method.DELETE`(1)。

### 实现（最小安全集）

- **`org.jsoup.parser.Parser.unescapeEntities(text, inAttr)`** —— 两侧；语义 = commons-text `unescapeHtml4`
  （宿主直调 `html-format.ts`；worker 走 `rpc('dom','unescapeEntities')` 回宿主，**不写第二份实体表**）。
- **worker `io.legado.app.help.http.StrResponse`** ctor（复用本文件 `strResponse`，与 `java.ajax` 同一 HTTP 语义）。
- **宿主 `makeStrResponse` 补 `statusCode()`**（此前只在 worker / `syncHttp` 有 ⇒ 同一响应视图两处不一致）。
- **路由前缀放行**：`org.jsoup.Jsoup` · `org.jsoup.Jsoup.parse` · `org.jsoup.nodes.Document` · `org.jsoup.nodes.Element` ·
  `org.jsoup.parser.Parser` · `io.legado.app.help.http.StrResponse[Kt]`。
  ⚠️ **刻意不放** `org.jsoup.select.Elements`（连带 `clone`/`text(写)`/`child(i)`）与 `Jsoup.connect`（HTTP 客户端语义）⇒ 对应源留 L1。

### 结果与验证

- **锁 L1 22 → 9**（放行 13 源：org.jsoup 9 + StrResponse 4）。剩余 9 = JavaImporter+unsafe-ns（7）· `select.Elements`（找书啦，1）· `Bitmap`+`CookieManager/setCookie`（爱腐文，1）。
- `packages/core/src/__tests__/orgjsoup-strresponse-522.test.ts` **4/4**：worker 与 L1 **逐项对拍**（unescapeEntities / Jsoup.parse / StrResponse）+ 路由判据。
- **core 全量 745/745**。
- 真源（3402 临时实例 · 隔离数据副本）：**存书啦 worker 15 条/342 章**，与 :3000 的 L1 结果**完全一致**；
  ®️爱丽丝书屋（StrResponse）在 **:3000 与 3402 结果相同**（均 `URL 非法` ⇒ 站点/规则侧既存问题，**非回归**）。
- 产物：bundle 重打（18.4MB，已 grep 新符号）· :3000 已重启（613 legado 源）。

### 留账

- `#528` org.jsoup 剩余 API（`select.Elements` 构造 · `Element.clone()` · `text(写)` · `child(i)` · `parseBodyFragment`）——只服务 1 源。
- `#529` `org.jsoup.Jsoup.connect`（HTTP 客户端语义）——两侧都未实现，2 源。
- `#530` `pnpm check:caps` 扩到**全 API 清单**（报告 §二.C.2 升级项）。
