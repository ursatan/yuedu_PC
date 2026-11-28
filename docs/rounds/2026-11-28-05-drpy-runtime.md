# 2026-11-28-05 · #891 C1：drpy 规则运行时（最小可用闭环）

> 承接 B3（五条导入通道全通）。这一步开始让源**真正取到数据**。
> 先按数据决定做哪类 JS：不是凭直觉挑 catvod。

---

## 1. 为什么先做 drpy（而不是 catvod）

按真实形态重新统计唯一 JS 站点（`api` 含 `.js`，按 `api|ext|key` 去重）：

| 方言 | 唯一站点 | 占比 |
|---|---|---|
| **drpy**（`api` 指引擎、`ext` 指规则文件） | **433** | **92.5%** |
| catvod JS spider（`__jsEvalReturn`） | 35 | 7.5% |
| 合计 | 468 | — |

> 注意这个 468 与之前分诊的「js 55」差很大：**55 是误判** —— 大量 `api` 以 `clan://` 开头的 drpy
> 站点掉进了 `LOCAL_SCHEME` 被判成 `local/blocked`。它们其实是本地包内的 JS 规则（B3 已支持包根解析），
> 分诊口径需要在 C2 修正。本轮先把运行时做出来。

**drpy 站点的真实结构**（来自语料）：
```json
{"key":"搜索 | 豆瓣","type":3,
 "api":"./lib/drpy.min.js",      ← 这是 drpy 引擎
 "ext":"./js/drpy.js"}           ← 这才是规则文件
```
⇒ 只看 `api` 后缀只能知道「要用 JS」，必须读 `ext` 才能拿到规则。

---

## 2. 实现 `packages/engine-tvbox/src/drpy/rule.ts`

| 函数 | 作用 |
|---|---|
| `parseDrpyRule(text)` | 受限 `node:vm` 执行规则文件，捕获 `var rule={…}` 与 `muban.模板.层级.字段='…'` 赋值 |
| `pdfa(html, rule)` / `pdfh(html, rule)` | 分号定位串取数：多段按下钻语义，单段取文本/属性；正则兜底 |
| `extractFields(html, fieldRule)` | 空段保持为空字段（真实 `desc` 里常有连续分号） |
| `expandTemplate(tpl, vars)` | 展开 `{fyclass}` / `{fypage}` 等占位，未提供的原样留下 |
| `parseClass(rule, html)` | `class_parse` 三段式（容器 / 名称规则 / ID 正则）→ 分类表 |
| `categoryList(parsed, html)` | 用 `muban[模板].二级.tabs / .desc` 从列表页取条目 |

直接复用 `@yuedu/core` 的 `jsoupSelect`（新增一条公共出口）—— 包括 `:eq(n)` 伪类，
这正是真实 `007影视.js` 里 `.data:eq(1)&&Text` 依赖的能力。

**安全**：`node:vm`、不给 `require/process`、`codeGeneration:{strings:false,wasm:false}` 堵住
`Function('…')` 逃逸、2 秒超时。这不是绝对边界（vm 不是隔离机制），完整隔离归 C2 的 worker 池。

### 踩坑

1. **muban 代理导致 `JSON.stringify` 栈溢出**：惰性 `get` 对 `toJSON` 也返回代理对象，
   stringify 认为有 `toJSON` 就递归调用自己。修法：`toJSON`/`toString`/`valueOf`/`then`/`constructor`/`__proto__`
   一律返回 `undefined`。
2. **规则没写「模板」字段**：老规则偶有此写法。现在只有一个模板时兜底使用；
   引擎测试一开始也因漏写 `模板` 而返回 0 条，正好验证了这个兜底的必要性。

---

## 3. 引擎接线 `packages/engine-tvbox/src/engine.ts`

- `capabilities` 从 `[]` 变为 **`['home','category']`**（只加跑通的两项）；
- `compile()` 保留 `raw._ruleText` → `CompiledTvBoxSite.ruleText`；
- `home`/`category` 走 `drpyList()`：解析规则 → 展开 url 模板 → `ctx.http.request` 取页 → 分类/列表解析；
- **诚实降级**：缺规则原文、jar/catvod 源、取页失败，都返回空列表 + 明确 `hint`，不静默白屏。

### `_ruleText` 从哪来

本地 `.js` 蜘蛛通过 `/api/tvbox/assets` 导入时，服务端把规则原文一起写进源：

```
上传 007影视.js（8222 字符）→ 源 raw._ruleText 已落库（实测确认）
```

这样虽然 drpy 的 `ext` 是 `./js/xxx.js` 这种脱离上下文就无法还原的相对路径，本地源仍能跑。

---

## 4. 用例与检查

| 包 | 数量 | 新增 |
|---|---|---|
| `engine-tvbox` | **79** | drpy 规则 11 + 引擎取数 7 |
| `facade` | 154 | — |
| `apps/server` | 319 | — |

`pnpm -r typecheck` 全过。真实 `007影视.js` 能解析出
`title=007影视`、`模板=首图2`、`muban['首图2']['二级']['desc']`。

---

## 5. 首版边界（明确不做）

- `lazy:'js:…'` 二次求值、`filter` 筛选、变量占位 `{{ali_token}}`
- 搜索 / 详情 / 播放（`capabilities` 没声明，UI 不会出现入口）
- catvod JS spider 装载（35 个站点）
- 在线配置里 drpy 规则的**远程解析**（本地包内的规则可通过 B3 包根取到，C2 接）

---

## 6. 下一步 C2

1. **分诊修正**：`clan://` 开头的 JS api 在包上下文里应归 js 而非 local/blocked（当前 433 个站点被误判）；
2. **包内规则注入**：`POST /api/tvbox/package` 解包后，把 `ext` 指向的包内 `.js` 原文注入到站点 `_ruleText`；
3. **catvod 装载**：`__jsEvalReturn` / `export default` → `globalThis.__JS_SPIDER__` + 方法映射；
4. **lazy js**：进 worker 池（`core/sandbox`），与 hiker 桩共用一份 API 表，防止 L1/worker 漂移；
5. search / detail / play 的最小闭环。
