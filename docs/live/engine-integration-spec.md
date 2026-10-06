# Engine-Integration-Spec 引擎接入规范（契约面）

> 摘要：新增引擎只实现 `RuleEngine` 契约 + 统一数据模型，**不动 UI、不改 facade**；引擎之间禁止互相 import
> （eslint `no-restricted-imports`）。共享层改动必须同步 L1 与 worker 两处实现。
> ⚠️ 2026-10-06（`#263`）按主题二分册：**本文 = 契约与接入**；**适配落地细节**（渲染分层 / URL 构造 / 登录 /
> 用户源持久化）→ [`engine-integration-impl.md`](engine-integration-impl.md)。
> 全文快照 → `../archive/engine-integration-spec-full-20261006.md`。

## 1. 必须实现的最小面（`RuleEngine`）

```ts
interface RuleEngine<TRule> {
  kind: string;                        // 'legado' | 'maccms' | 'rss' | 'haikuo' | ...
  version: string;
  capabilities: EngineAction[];        // ['home','category','search','detail','content']
  detect(raw): boolean;                // 能否处理这份源配置
  compile(raw): CompileResult<TRule>;  // **只做解析 + 校验，不做网络**
  validate(rule): ValidationIssue[];
  search(rule, req, ctx): Promise<UnifiedListResult>;
  home? / category? / detail? / content? / play? / decodeImage?   // 可选，按 capabilities 声明
}
```

要点：**引擎私有字段放各自 `TRule`**，facade 不感知；跨引擎只走 `Unified*` 模型。`compile` 必须**纯函数**
（可缓存、可并发），网络/状态只在 `search/home/…` 里做。UI 按 **`capabilities`** 决定入口显隐，
**不要写 `if (kind === 'rss')`**。

## 2. 统一数据模型（facade → UI 只认这些）

| 模型 | 关键字段 | 说明 |
|---|---|---|
| `UnifiedItem` | `id / kind / title / cover / subtitle / summary / tags / layout / payload` | `kind: 'book'\|'video'\|'article'\|'audio'\|'image'\|'file'`；`layout` 决定 UI 组件 |
| `UnifiedListResult` | `items / page{page,pageCount,total,hasMore} / filters / hint` | `filters` = 发现页/筛选的统一载体；`hint` 解释「为什么空」（见 impl §7） |
| `UnifiedChapter` | `title / payload{chapterUrl} / order / isVolume / isVip / isPay / tag` | 目录统一模型 |
| `UnifiedContent` | `paragraphs / media / subContent / imageStyle / imageDecode` | 正文 / 媒体统一模型 |
| `UnifiedDetail` | `id / kind / title / cover / subtitle / summary / tags / meta / chapters / coverDecode` | 详情统一模型 |
| `EngineError` | `code / engine / sourceId / stage / retryable / trace` | **禁止抛裸 Error 到 facade** |

## 3. 筛选 / 发现的统一语义（跨引擎复用）

```ts
interface FilterGroup { name: string; key: string; options: FilterOption[] }
interface FilterOption {
  name: string; value: string;
  header?: boolean;                                 // 分组标题（不可点）
  kind?: 'url'|'text'|'button'|'toggle'|'select';   // 交互类型
  layout?: { flexGrow?: number; flexBasisPercent?: number };
  chars?: string[]; default?: string; action?: string;
}
const EXPLORE_INPUT_KEY = '$input';                 // filters.$input = JSON 的交互输入态
```

- **提交方式**：选分类 → `filters[key] = value`；交互控件 → `filters.$input = '{"频道":"男生频道"}'`。
- **引擎侧持久化**：`ctx.storage` **按源**存（legado 用 `explore-input:<sourceId>`），下次求值注入脚本。
- **RSS 引擎**：分类 = 分组/标签，直接复用 `FilterGroup`；**海阔小程序**的「页面参数」与 `$input` 同构，勿另造字段。
- 发现页可用判据 = **源侧有「发现入口字段」**（legado = `exploreUrl` 非空）**且**未被源侧开关禁用（`enabledExplore`）。

## 4. 能力隔离与共享

- 共享能力放 `packages/core`：`selector` · `sandbox`（worker 池 + L1 求值）· `net` · `store` · `diag`。
- **改共享层要同步两处**：`selector/js.ts` 的 `makeJavaStub`（L1）与 `sandbox/worker-pool.ts` 的 worker 内 java
  绑定 —— 历史教训：worker 手抄副本漂移导致 11 个 API 缺失 / 签名不符。已有测试兜底。
- 需要 DOM/Proxy 等**不可结构化克隆**的绑定 ⇒ 走 `env.jsEvalSync`（进程内同步），不要丢进 worker 池。

## 11. 新引擎接入 checklist

1. 新建 `packages/engine-<name>`，只依赖 `@yuedu/core`；`kind` 唯一；在 `apps/server` 注册进 registry。
2. `detect()` 用**源配置的排他特征**判定（legado: `bookSourceUrl`+`ruleSearch`；maccms: `apiUrl`；rss: `feedUrl`），
   避免误判已有源。
3. `compile()` 输出 `TRule` + `ValidationIssue[]`；旧格式在此做迁移（参考 `engine-legado/src/legacy`）。
4. 实现 `capabilities` 里声明的方法；未实现的 capability **直接不声明**（facade 自动跳过）。
5. 补测试：`compile` 正/负例 + 每个 capability ≥ 1 例，并跑 `node scripts/gen-capability-matrix.mjs` 更新矩阵。
6. 真实源验证：至少 1 个可用源端到端（列表/详情/正文/发现），结论写进当日记录。

## 12. 已知的统一层缺口（后续排期）

- `UnifiedItem.layout` 只有 `grid-card / wide-card / text-row`；RSS 的「时间线」、海阔的「瀑布流」需新增枚举 + UI 注册表。
- 分页只有 `page/hasMore`；RSS 的「游标分页」需新增 `page.cursor`。
- 订阅（收藏）与阅读进度模型未进契约（现各自在 app 内置）；多引擎统一后再抽。
