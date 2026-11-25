# 2026-10-20（`#550` 源医生 v2 第一刀：内联诊断 + 归因表 + 诊断卡）

> P2-c 之后按用户口径走「**无 LLM** 的源医生」：`#550` = A（编辑器内联诊断）+ D（失败归因表）+ E（调试诊断卡）。
> 判据全部复用 `#521`/`#542`（同一实现，不抄第二份）。

## 1. 交付

| 件 | 落点 | 说明 |
|---|---|---|
| **A 内联诊断** | `apps/server/src/index.ts` `POST /api/doctor/inspect` | 吃**编辑器里未保存的 raw** → `{kind, counts, findings}`；findings 带 `fix`（字节级补丁 + `all`） |
| **A UI** | `apps/web/src/WorkshopEditor.vue` | 字段旁红/黄/蓝点（hover 出消息）+ 字段下方消息列表 +「修复」一键应用；**打开即体检 + 编辑防抖 700ms**；过期回包丢弃（连续打字不乱序） |
| **A 汇总** | 同上动作条 | `🩺 2 错 / 1 警 / 3 提示`（体检中显示「体检中…」） |
| **D 归因表** | `packages/core/src/diag/diagnose.ts` | 10 个 code（SELECTOR_MISS / JS_SYNTAX / JS_TIMEOUT / HTTP_403 / HTTP_429 / EMPTY_CONTENT / NETWORK / UNSUPPORTED / SOURCE_INVALID / SOURCE_DISABLED）+ **结果形状判据**（tocError / 0 条 / 0 章 / 0 段 / CF 页）+ 未知错误兜底（要求看 trace） |
| **D 导出** | `packages/core/package.json` 新增 `"./diagnose"` 子路径 | ⚠️ web 若从 `@yuedu/core` 全量导入会把 **jsdom/node:vm** 拖进浏览器包（首次构建直接失败）⇒ 只导出这个纯字符串模块 |
| **E 诊断卡** | `apps/web/src/views/WorkshopView.vue` 单源调试区 | 把 `dbgError` / 结果形状翻成「code + 标题 + 原因 + 下一步」卡片 |

## 2. 验证

- **core `diagnose-550` 4/4**：13 个错误串逐条对拍（表里每行都要能命中）· 结果形状 6 例 · 健康结果/空输入**不报**（防「永远报警」）· 未知错误兜底。
- **端到端**（临时 `PORT=3100` + 独立 `YUEDU_DATA_DIR`，不动用户的 `:3000`）：
  POST 一个坏源 → `counts={error:2,warn:0,info:3}`，`L002:ruleContent.content:FIX`（零宽字符带补丁）、`L008`（语法错）、`L009`×3（必填）。
- **core 全量 777/777**（773 + 新增 4）· `vue-tsc --noEmit` 干净 · `pnpm --filter web build` ✓（32.3s）· core/server typecheck 干净。
- 产物：`server-bundle.mjs` 重打（含 `/api/doctor/inspect`）+ `apps/web/dist` 重建 ⇒ **`:3000` 需重启**。

## 3. 设计取舍（写进代码注释）

- **诊断失败静默**：体检是辅助，服务没起/超时不能打断编辑。
- **补丁只做字节级替换**（`search`/`replace`，`all` 控制全局）：不做语义重写 —— 与 `#542` 的 `fix-plan` 同一口径。
- **只报「能定位到字段」的问题**：`L010`（L1 强留）的 field 是 `jsLib/规则`，只在汇总里计数（不冒充字段）。
- **归因表有顺序**：具体错误（选择器/JS 语法）> 泛化错误（HTTP/网络），否则 `403` 会把「JS 语法错」吃掉。
- **结果形状优先于错误串**：`tocError` / 0 章 / 0 段 / CF 页特征 —— 这些比错误码更接近真因。

## 4. 留账

- `#551`：单字段试跑（`POST /api/doctor/probe`）+ 选择器探针（命中数 + 样本 + 0 命中启发式候选）——**下一刀**。
- `#552`：巡检 + toast 播报。
- `#543`：35 条补丁仍挂账（编辑器里的「修复」现在能一键应用，但要用户逐条点）。
