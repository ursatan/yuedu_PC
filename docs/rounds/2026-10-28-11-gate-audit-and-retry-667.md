# `#667` 阅读失败可见 + 过闸链路全面梳理（含 4 处修正）

> 2026-10-28 下午 · 用户两件：①「失败时给一次可见提示（或自动重试一次）」；②「查找所有过闸代码，
> 包括补丁，重新梳理逻辑，分析是否存在问题」。

---

## Part 1 · 翻章失败：自动重试一次 + 明确提示（已改）

`apps/web/src/stores/reader.ts` 的 `openChapter()`：

- 取正文**失败自动重试一次**（间隔 700ms），只对**抛错**重试（`正文为空` 属内容结论，不重试）；
- 提示改成 `正文加载失败（已自动重试一次）：…`，让用户知道不是快捷键坏了、也不是「卡在上一章」。

为什么值得重试：这类失败多为站点瞬时限流 / 过闸途中的抖动，服务端 `#664`/`#665`/`#666` 已修掉大头，
剩下一层抖动一次重试常能过。

---

## Part 2 · 过闸链路现状（一张图）

```
引擎（webView 源）
  └─ ctx.webRenderer ──► 分层渲染 renderer.ts
        L4 桌面桥 → L3 常驻会话（renderWithSession, preferVisible）
                 → L2 无头 dump-dom → L1 静态
        会话渲染内部（browser-session.renderInSession）
          ① readVisiblePage：同 URL 只读复用 / 同源不同 URL 导航可见页（等挑战过去 ≤12s）
          ② 否则新开 render tab 导航（拿到挑战页 ⇒ 判失败返回 ''）
  └─ 结果为空或挑战页 ⇒ ctx.renderChallenge ──► hub.renderChallenge（缓存/冷却/清水印）
                                                 └─ antibotReplay ──► antibotPassPage（有头）
                                                       ├ 渲染 3 次（warm 1.2s / cold 6.5s / 兜底 1.5s+4s）
                                                       ├ 失败：已清关 host 不弹窗；否则按源 2min 冷却开窗
                                                       └ 成功：clearedHosts / antibotClearedHosts / 回收 cookie

引擎（普通源）  ctx.http ──► hub 的 http 包装：preflight（clearedHosts）→ 直连 → 撞盾 ⇒ tryReplay
验证窗（verification.ts）：900ms 探针判清关 → 收割 UA + Cookie → 僵尸判定（判死前先探活）
```

---

## Part 3 · 本轮审计发现（4 处已修）

### 3.1 【严重，本轮引入】渲染返回空 ⇒ **过闸通道被整段跳过**

`#664` 让渲染层「只拿到挑战页就返回 `''`」，但引擎 webView 分支的钩子写在 `if (html) { … }` 里：
空串不进 ⇒ `renderChallenge` 一次都不调 ⇒ `resp.status = 0` ⇒ 引擎报 `NETWORK@request`，
**验证窗永远不会弹**。判据已改成「无 HTML **或** HTML 是挑战页」。

### 3.2 【中】`antibotHtml` / `antibotTried` 两条路**键不一致**

- HTTP 路径：`` `${sourceId}|${url}` ``
- `renderChallenge`（我 `#658` 写的）：只有 `url`

后果：同一 URL 从两条路来会**各重放一次**（多花 6~8s 与渲染额度），且跨源同 URL 互相污染缓存。
已统一为 `${sourceId}|${url}`。

### 3.3 【中】判死前**没有探活**（又一次「间接信号」）

`verification.ts` 的 `noteCdpResult` 数到 3 次导航/录屏失败就直接结束会话。
但页面连续重导航时这些命令本来就会超时（`#665`/`#666` 已因同类误判栽过两次）。
现在判死前先 `Runtime.evaluate('1')`（2s 上限）：能回 ⇒ 计数清零、不判死；不能回才收摊。

### 3.4 【中】挑战判据还有第 3 份副本

`index.ts` 的 `looksLikeChallengePage` 只扫前 2KB、把 `challenge-platform` 当硬特征
—— 正是 `#662` 假阳性的同款。已改为直接调 core `isChallengePage()`（带体积门）。
现在只剩两处判据：core（唯一真源）与 `verification.ts` 的 `CHALLENGE_RE`（判「探针取回的当前页」，
样本只有 3KB，天然不会误判大页——但语义仍应视为同一族，改时要一起看）。

---

## Part 4 · 仍然存在的问题（未改，供决策）

| # | 问题 | 影响 | 建议 |
|-|-|-|-|
| A | **两套「已清关」状态**：server `clearedHosts`（预检用）与 hub `antibotClearedHosts`（冷却豁免用），各自更新 | 极端情况下预检说「已清关、跳过直连」，hub 却说「不在豁免、冷却中」⇒ 直接失败 | 合一：清关判定只在 hub，server 预检改成问 hub |
| B | **三重弹窗抑制叠加**：每 URL 冷却 10min（hub）+ 按源 2min（server）+ 已清关 host 不弹窗（server） | 能工作但难推理，排查时要同时看三处日志 | 明确优先级：已清关不弹窗为准入口，另两条降级为兜底，并在注释里写清顺序 |
| C | `readVisiblePage` 同源导航路径等待上限偏高：`waitForLoad(15s)` + settle(12s) | 单请求最坏 ~27s，用户体感「慢」 | 按 host 是否已清关分档（已清关 6s / 未清关 15s） |
| D | `antibotPreflight` 是 **host 级**判断 | 「目录页清关过」⇒ 「正文页也跳过直连」，多数情况正确、偶有多花时间 | 可接受；若要做细，键改为 `host+路径前缀` |
| E | `antibotHtml` 缓存命中不再校验内容 | 若站点在 TTL 内改了页面结构，会返回旧 HTML | TTL 已有（`ANTIBOT_HTML_TTL_MS`），风险低 |
| F | 验证窗关掉后 `sessionUaBySource` 仍保留（内存） | 若用户换了 UA 场景（换源），旧 UA 可能不匹配 | 源删除/会话回收时清理；当前无实际案例 |

---

## Part 5 · 验证

- `tsc`：facade / engine-legado / server 干净；`vue-tsc`（apps/web）干净。
- 冒烟：无盾源（八叉书库）`category 20 条 · detail 142 章`；
  13txt 本轮因该 URL 的 CF 未放行而 `chapters=0`（弹窗 1 次、无 403、无进程退出）——
  属「首次需过闸」路径，不是本轮回归（同机另两本书的目录仍正常）。
- bundle 18.9MB。
