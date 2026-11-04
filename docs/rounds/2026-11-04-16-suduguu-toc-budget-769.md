# #769 速读谷目录截断（预算侧）修复 + 封面 14s 归因

> 日期：2026-11-04（当日第 16 轮）· 轮次号 `#769` · 上游线索：`#767`（定位）/ `#768`（留痕）/ `#477`（冻结本体）
> 现场：用户新 bundle 的 server cmd 日志（`[stall]`/`[toc]`/`[legado] 后续目录页失败`）
> 约束：只改代码与测试；真实库 `data/yuedu.db` **只读**（验证一律用 `tmp/probe769-*` 副本）；端口 374x，跑完释放；不碰 3000。

---

## 0. 结论（先看这里）

1. **目录截断根因已改（预算侧）**：`EngineHub` 的 60s 动作预算被页 1 之前的主线程冻结吃光后，`requestTimeout` 把页 2 裁到 **1000ms** ⇒ 站点回包要 ~300ms 也照样超时 ⇒ 旧代码静默返回 999 章。
   本轮给**目录后续页 15s 最小独立预算**，并把 **detail（详情+目录）动作预算放宽到 75s**（只这一个动作）。
2. **真实书页数修正**：`我在精神病院学斩神` = `https://www.suduguu.com/399/`，站点实际 **2033 章 = 999 + 999 + 35**（三页）。
   - `1050` 不是这本书：`1050 = 999 + 51` 是 `#768` MOCK 的数、《灵境行者》`/408/` 的数。本轮报告以 **2033** 为准。
3. **修复后实测**：
   - 真实站 `/399/`：**2033 章**，`tocError=""`；40 张封面洪峰下 `done@4.17s`（基线 `done@5.63s`）。
   - MOCK 页 1 = 55s / 页 2 = 6s：**1050 章**、`tocError=""`（旧代码同场景 = 999 + `>4338ms` 超时，见 `#768`）。
   - MOCK 页 1 = 55s / 页 2 = 16s：**1050 章**、`tocError=""`（证明 15s 下限真的生效）。
   - MOCK 页 1 = 55s / 页 2 = 30s：**999 章** + `tocError=请求超时（>19384ms）`（证明 75s 上限与 `ctx.signal` 取消仍在，没有把坏站拖到失控）。
4. **封面 14s 不是站点/CDN 慢**：同一批 `www.suduguu.com` 封面直连 **0.18–1.0s**（冷连接偶发 ~2.4s），本机 `/api/proxy` 空载 **0.20–0.41s**。
   用户日志的 14s ≈ 上游 ~0.3s + **「无解密规则的封面也排进解密链、等前台闸 `waitIdle` 最多 5s」**（本轮已跳过）+ **主线程冻结**（`#477`，5s 级 `[stall]` / 4–38s `recover`）。
5. **冻结源头仍未定位**：用户日志里所有 `blocks` 都很小（`l1-eval 1/232ms`、`worker-spawn 4/15ms`、`fast-expr 14/1.6ms`、`cover-decode 48/127ms`）⇒ 不是这些已埋点的同步活；5s 级 stall 仍是未埋点同步段。`#477` 继续观察。

---

## 1. 改动

| 文件 | 位置 | 改动 | 为什么 |
|---|---|---|---|
| `packages/engine-legado/src/engine.ts` | `requestTimeout()` 签名（~170-202） | 新增 `floorMs` 参数；新增常量 `TOC_PAGE_MIN_TIMEOUT_MS = 15_000` | 页 2 不再被 `deadlineAt` 裁到 1s；默认下限仍是 1s（其它请求行为不变） |
| 同上 | `fetchRuleUrl` 的 `interp`（3150）/ `timeout`（3535） | `interp.timeoutFloorMs` 透传给 `requestTimeout` | 只让**目录后续页**享受 15s 下限 |
| 同上 | `httpOpts.signal`（3541） | `signal: ctx.signal` | 此前 `ctx.signal` 在引擎里**没有消费者**；15s 下限会绕过行动预算。接上后到点真正 abort 在途请求 |
| 同上 | 目录页 2 抓取（4511-4512） | `timeoutFloorMs: TOC_PAGE_MIN_TIMEOUT_MS` | 见上 |
| `packages/facade/src/hub.ts` | 常量（253） | `DETAIL_ACTION_BUDGET_MS = 75_000` | 只放宽 detail：页 1 冻结后仍给页 2 留出 15–20s |
| 同上 | `makeContext`（941/944） | 新增 `budgetMs` 参数，`signal/deadlineAt` 用它 | 预算从「全局 60s」变成「按动作给」 |
| 同上 | `run()`（2475） | `action === 'detail' ? max(timeoutMs, 75s) : timeoutMs` | 搜索/发现/正文预算口径不动 |
| 同上 | `hasImageDecodeRule()`（2317） | 判断源是否声明对应解密规则 | 代理侧闸门判据，与 `decodeImage` 取值完全一致 |
| `apps/server/src/index.ts` | `/api/proxy` 解密闸（6462） | `needDecode = … && hub.hasImageDecodeRule(sid, isCoverImg)` | 无规则的图不必排串行链、不必等前台闸（上限 5s） |
| `apps/web/src/components/ReaderOverlay.vue` | `tocPartialHint`（1053）+ 两处模板（4420/4493）+ 样式（5662） | `tocError` 非空且 chapters>0 时显示一行「目录可能不全：后续页请求失败」 | 不挡阅读；空目录仍走原空态；悬停 `title` 看引擎原话 |
| `packages/engine-legado/src/__tests__/pagination.test.ts` | 新增 `#769①/②` | ①剩余预算 0.8s 时页 2 仍拿 ≥15s 且带 `ctx.signal`；②无 deadline 时页 2 仍是 60s 上限 | 防回归 |

---

## 2. 复现与验证（真实站）

环境：新 bundle + `tmp/probe769-w1`（真实库副本，书架清空以避免后台书架更新抢流量）；端口 3742；N = 40 张 `www.suduguu.com` 封面同时发起，250ms 后跑 `/api/run/stream` detail。

| 场景 | `done` 时刻 | chapters | tocError | 目录页证据 |
|---|---|---|---|---|
| 空载基线 | **5.632s** | **2033** | `""` | `[toc] els=999 base=/399/` → `els=999 base=/399/p-2.html#dir` → `els=35 base=/399/p-3.html#dir` |
| 40 封面洪峰 | **4.170s**（从洪峰起 4.469s） | **2033** | `""` | 同上；封面 40/40 200，P50=4306ms / P95=7321ms / max=7505ms（**同域 40 并发**受流量闸限流，不是单图延迟） |

对照「之前」：用户日志本轮 `[toc] 999 章目录 10.74s / 12.48s` + `[legado] 后续目录页失败 … 请求超时（>1000ms）`；`#768` 的 MOCK 是 `4338ms` 上限 + 999 章。

> `2033` 的三页来自直连核对：`/399/` p-1=999、`p-2.html`=999、`p-3.html`=35，三者 href 零重叠（`union=2033`）；
> p-3 的「下一页」指回 `p-2.html#dir`（站点自身回环），引擎靠 URL `seen` 去重停链。

### 2.1 MOCK 验证（页 1 吃预算，页 2 延迟可控）

| 页 1 延迟 | 页 2 延迟 | 总耗时 | chapters | tocError | 说明 |
|---|---|---|---|---|---|
| 55s | 6s | 62.56s | **1050** | `""` | 旧代码页 2 只剩 ~5s ⇒ 必失败；新代码页 2 拿 20s ⇒ 成功 |
| 55s | 16s | 72.20s | **1050** | `""` | 16s > 旧剩余 5s，证明 **15s 下限**生效 |
| 55s | 30s | 75.35s | **999** | `请求超时（>19384ms）` | 75s 行动上限 + 页 2 剩余 19.4s，**失败原因明确**、不无限拖 |

---

## 3. 封面 14s 的构成与结论

### 3.1 站点/CDN 侧：不慢

- 直连同一批封面（Node fetch，带移动 UA）：**0.18–1.02s**，首次冷连接最慢 ~2.4s；4 张一组重复两轮，第二轮 0.17–0.35s。
- `/api/proxy` 空载（3742）：4 张全新冷封面 **0.20–0.41s**（首张 1.35s 为冷连接）。
- 结论：`www.suduguu.com` 图片本身没有 14s 量级的等待。

### 3.2 我们侧：两段可解释的等待

1. **前台闸白等（已修）**：`/api/proxy` 对**任何**带 `sid` 的图片都走 `queuedDecodeImage`，它先排串行链、再 `foregroundGate.waitIdle()`（`yieldMaxMs = 5000`），**然后**才调 `hub.decodeImage`。
   而速读谷 `coverDecodeJs` 为空（只读库确认），`decodeImage` 只会返回 null ⇒ 这 5s 是纯白等。
   → 本轮改成「没有对应解密规则就不排队」：实测前台 detail 在飞时 4 张冷封面 **0.97s**（空载 0.20–0.41s），不再出现固定 5s 台阶。
2. **主线程冻结（`#477`，未修）**：用户日志同一窗口内 `[stall] stall ms=5054`（`recover 7736`）、`stall ms=5052`（`recover 37980`），
   `blocks` 只有 `l1-eval 1/232ms`、`worker-spawn 4/15ms`、`fast-expr 14/1.6ms`、`cover-decode 48/127ms`。
   代理 handler 的「读流 → 解密 → send」需要事件循环推进，冻结会把 **0.3s 的图**拖成 5s/10s/14s 墙钟。
   ⇒ 14s = 上游 ~0.3s + 白等 ≤5s（已消）+ 冻结数秒（仍在）。

### 3.3 `#747` 10s 体预算的角色

`BODY_DEADLINE` 是**响应体读取**的预算；本批封面响应体都在 0.2–1s 内到达，正常情况下不会触发。
它只在「冻结把读流回调推迟到 10s 之后」时才表现为快速失败/占位 —— 属于冻结的**次生现象**，不是 14s 的主因。

---

## 4. 测试 / 构建

| 项 | 结果 |
|---|---|
| `pnpm --filter @yuedu/engine-legado typecheck` | 通过 |
| `pnpm --filter @yuedu/facade typecheck` / `@yuedu/server typecheck` | 通过 |
| `pnpm --filter @yuedu/web typecheck` | 通过 |
| `pnpm --filter @yuedu/engine-legado test` | **316 / 316**（新增 `#769①/②` 两条；分页文件 9/9） |
| `pnpm --filter @yuedu/web test` | **630 / 630** |
| `pnpm --filter @yuedu/desktop build:server` | 成功 |

bundle 字节（`#768` 对比 → 本轮）：

| 文件 | #768 | #769 |
|---|---|---|
| `apps/desktop/server-bundle.mjs` | 20688190 | **20690470**（+2280） |
| `apps/desktop/dom-worker.mjs` | 13019907 | **13019907**（不变） |
| `apps/desktop/batch-child.mjs` | 18440301 | **18442357**（+2056） |

端口：3741/3742/3744/3732 均已释放；3000（用户桌面服务）未触碰。

---

## 5. 用户侧动作

1. 重启桌面端（加载新 `server-bundle.mjs`）。
2. 按原顺序复现：哔咔 40 封面 → 关闭 → 速读谷「完结小说」→《我在精神病院学斩神》→ 详情 → 目录。
   - 预期：目录 **2033 章**（999/999/35），`[toc]` 行出现三次、末次 `els=35`。
   - 若仍只剩 999：看 cmd 里 `[legado] 后续目录页失败…（请求超时（>Ns））` 的 N —— N≈15000–20000 说明是站点真慢/网络断，不再是预算裁到 1s。
3. 目录部分成功时，界面会出现一行虚线小字「**目录可能不全：后续页请求失败**」（鼠标悬停可看引擎原话）；目录完整时不出现。
4. 封面若仍偶发 >5s：那是冻结（`#477`）叠加，不再是解密闸白等；把当次 `[stall] … blocks=…` 行发我。

---

## 6. 仍未知 / 未做

- **冻结本体（`#477`）**：`blocks` 全小 ⇒ 未埋点的同步段；需要下一次定向插桩（不在本轮范围）。
- **40 张同域封面并发**：P95 7.3s 来自流量闸（每域并发上限）+ 站点限速，属设计内限流；单张场景已无 5s 白等。
- **p-3 之后是否还有页**：站点把 p-3 的「下一页」指回 p-2，`seen` 去重后停链；若站方后续改分页需重测。
- **界面轻提示**：只做了 typecheck + 模板实现，未跑浏览器视觉验收（避免触碰 3000 的用户实例）。
- 真实库 `data/yuedu.db` 全程只读；验证用的是 `tmp/probe769-w0/w1/m1` 副本。
