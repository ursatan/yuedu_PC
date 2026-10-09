---

## 第十四批（`#378`，2026-10-09）：`/api/proxy` 上游 4xx 透传（502 语义错位）

### 缘起（用户报障）

「RSS：阅读 · 全版本汇总：`https://momoa.cc.cd/下载/xz`，**页内「测试版」链接 获取：全部 HTTP 502 错误**，其余已正常加载；**上午修过，可以加载了，现在又 502，App 端正常**」。

（注：`#367` 的注释里已写过**同一个症状原文** —— 上午修的是蓝奏云 WAF 的 UA 分流，与本条同形但不同因。）

### 归因（已实测闭合）

1. **卡片数据源**：该页「测试版」卡片是 JS **动态**拉的（`<div id="repoContainer">` + 「点击展开卡片加载 · 支持 ETag 缓存 · 稳定版 + 测试版」）。页内脚本直连 **`https://api.github.com/repos/<owner>/<repo>/releases/...`**（~10 个 legado 分支仓库 × 2 类 stable/beta ≈ 20+ 请求）。
2. **iframe 内被 NET 桥改写**到 `/api/proxy`，服务端用 `PROXY_UA_MOBILE` 拉取。
3. **GitHub 未认证 API 限流 = 60 次/小时/IP**（实测 `{"limit":60,"remaining":5,"used":55}`；打满后 `remaining:0, used:60`）。页面一次加载 ~20+ 次 ⇒ 几分钟耗尽 ⇒ 上游回 **403**（`x-ratelimit-remaining: 0`，body `{"message":"API rate limit exceeded for ..."}`）。
4. **旧行为的错**：`res.status >= 400` **一律** `reply.code(502).send({error:'UPSTREAM_403'})` ⇒ 站点脚本 `if(!res.ok) throw new Error('HTTP '+res.status)` 把 **502** 显示为「⚠️ 获取失败 HTTP 502」（`⚠️ 获取失败` 文案属站点，状态码来自我们）。
5. ⇒ **「上午能加载 / 下午又 502」= 限流窗口重置 ↔ 耗尽**（`reset` 时间戳），**不是站点故障**；**App 端正常** = 手机 App 走自己的网络出口 / 独立配额。

### 缺陷类别（本条的真正价值）

**把「上游明确的拒绝语义」伪装成「中介故障」**：502 的语义是「网关自己没从上游拿到有效响应」，而 4xx 是上游**成功回应了、只是拒绝**。把拒绝说成故障，会让**读状态码的调用方**做出错误判断（本例：站点把 403 限流当 502 加载失败，用户看到的是「站点坏了」而非「等一会儿」）。

### 修法（判据抽唯一实现）

- **新 `apps/server/src/proxy-status.ts`**（唯一实现，可单测）：
  - `proxyStatusAction(status)`：`≥500 → 'gateway-502'`；`≥400 → 'passthrough-4xx'`；`<400 → 'pass'`。
  - `isRateLimited(status, headers)`：`429`，或 `x-ratelimit-remaining === '0'`（GitHub 等用 403 + 该头表达配额耗尽 ⇒ **必须读头**，光看状态码无法与防盗链 403 区分）。
  - `UA_RETRY_STATUS = {400, 403, 429}`：值得换 UA 补发的码。
- **`apps/server/src/index.ts` 接线**：
  - 响应段：`passthrough-4xx` ⇒ `reply.code(res.status)` + 透传 `retry-after` / `x-ratelimit-remaining` / `x-ratelimit-reset` + **上游 body**（GitHub 的限流 message 比我们的信封更有诊断价值）；`gateway-502` ⇒ 仍 `UPSTREAM_xxx`。
  - **Referer 阶梯**：`isRateLimited` ⇒ `break`（限流换 Referer 无用，只白打一次并把枯竭配额再扣一次）。
  - **UA 兜底（`#367` 扩展）**：条件由「仅 400」→ `UA_RETRY_STATUS`（400/403/429），但 `isRateLimited` 时**不补发**。
- **对既有场景安全**：图片/媒体代理的消费方是 `<img>`/`<video>`，**不读状态码**；只有脚本类调用方关心 ⇒ 透传是净收益。

### 验证（全部真跑）

- **单测**：新 `proxy-status.test.ts` **8/8**（4xx 逐个透传 · 5xx 仍 502 · `<400` pass · 429/remaining=0/数组形态 · 403 未耗尽≠限流 · UA_RETRY_STATUS 边界）。server 全量 **102 个 / 101 pass**（唯一 fail = `login-window.test.ts` 的 Preferences「Crashed vs Normal」，**与本次改动无关**：它用真 Chromium、耗时 109s、属环境时序抖动，见 `#316` 同类）。
- **临时实例 3498**（新 bundle，独立数据目录 `/f/.tmp-r3-data-378`）curl 四态：
  | 场景 | 旧行为 | 新行为（实测） |
  |-|-|-|
  | 上游 404 | 502 | **404** ✅ |
  | 上游 403 限流（`x-ratelimit-remaining:0`） | 502 | **403** + `x-ratelimit-*` + GitHub message ✅ |
  | 上游 429 | 502 | **429 Too Many Requests** ✅ |
  | 上游 500（对偶） | 502 | **502 `UPSTREAM_500`** ✅ |
  | 正常 200（对偶） | 200 | **200** ✅ |
- typecheck `@yuedu/server` **0 错**；server bundle 18.1MB（patch 3/3）。

### 待验 / 后续

- 用户重启 3000 后：momoa.cc.cd「测试版」卡片应显示 GitHub 的真实状态（限流时是 403/「API rate limit exceeded」，**不再是 502**）。**根治限流仍需用户侧**（限流按 IP；可用 GitHub token 或错峰）—— 本条修的是**状态码语义**，不是配额。
- **`#378` 改 `apps/server` ⇒ 需重启 3000**。**回主线：`#212`。**
