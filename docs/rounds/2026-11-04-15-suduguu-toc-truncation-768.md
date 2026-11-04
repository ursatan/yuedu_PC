# #768 速读谷 999 章截断：60s 动作预算 + 页 2 静默失败

- 轮次：**768**（`docs/rounds/` 与 `git log` 复查无 768；上一轮 767）
- 日期：2026-11-04
- 前置：#767（`docs/rounds/2026-11-04-14-suduguu-toc-999-767.md`）
- 范围：**只加可观测**——不改源规则、不改真实 `data/yuedu.db`。
- 端口：3731（server-bundle）/ 3732（mock），收尾释放，未碰 3000。

---

## 0. 一句话

用户看到的 **999 章 = 页 1**：页 1 求值被主线程冻结拖到 30~57s，**吃满 `hub` 的 60s 动作预算**，页 2 请求只剩 4s 左右 ⇒ 超时 ⇒ 旧代码 `catch → break` **静默丢页 2**，把 999 当成功返回。
本轮已让这条路径**必留痕**：`tocError="下一页抓取失败：…（请求超时（>4338ms））"`，并且 999 章照常展示。

验证方式：真实站点 + 40 封面洪峰（**未复现** 999，1050 章/1.6s）；MOCK768 精确复现（**999 + tocError**，页 2 在 4.3s 超时）。

---

## 1. 改动点（`packages/engine-legado/src/engine.ts`）

```diff
       // parseChapters 之前
+      let tocWarn = '';
       const parseChapters = async (): Promise<UnifiedChapter[] | undefined> => {
...
           const fetchPage = async (nextUrl: string, fromContent: unknown) => {
             try { ... }
-            } catch {
+            } catch (e) {
+              tocWarn = `下一页抓取失败：${nextUrl}（${errText(e)}）`;
               return null;
             }
           };
...
             try {
               list = await new AnalyzeRule(env).setContent(pageContent, pageBase).getStringList(nextTocRule);
-            } catch {
+            } catch (e) {
+              tocWarn = `nextTocUrl 求值失败（${String(pageBase).slice(0, 90)}）：${errText(e)}`;
               break;
             }
...
       // 结果组装之前
+      if (tocWarn && !tocError) {
+        tocError = tocWarn;
+        warnOnce('toc:next', ctx.sourceId, `后续目录页失败，已返回已解析章节（目录可能不全）：${tocWarn}`);
+      }
       const result: UnifiedDetail = { ...baseDetail, chapters, ...(tocError ? { tocError } : {}) };
```

要点：

- **不改变返回结构**：仅当页 2+ 失败时多出 `tocError`；`chapters` 原样保留（999 不受影响）。
- UI 只在**目录为空**时用 `tocError` 渲染空态（`ReaderOverlay.vue:4402` 的 `!tocList.length`）⇒ 999 章照常显示；工作坊诊断 / `shelf-updater` / 日志能看到原因。
- `warnOnce('toc:next', …)` 保证每次请求只打一条，不刷屏。

### 新增回归锁（`packages/engine-legado/src/__tests__/pagination.test.ts`）

| 用例 | 断言 |
|---|---|
| `#768①` 页 2 抓取失败（TIMEOUT） | `chapters=1`（页 1 保留）+ `tocError` 含「下一页抓取失败」「TIMEOUT」 |
| `#768②` `nextTocUrl` 求值抛错 | `chapters=2` + `tocError` 含「nextTocUrl 求值失败」 |
| `#768③` 正常两页 | `chapters=4` + `tocError === undefined` |

---

## 2. 真实站点复现（用户顺序：40 封面 → 速读谷）

实例 3731（新 bundle、`YUEDU_DATA_DIR=tmp/probe768-w0`、`YUEDU_DEBUG_DETAIL=1`）+ 3732（mock，本轮先不用）。
封面来自临时库 `books` 的真实 URL（82 个，前 8 域名：`cdn.wtzw.com×15, www.suduguu.com×14, hongniuzyimage.com×13 …`），并发 40 张 `/api/proxy?...&cover=1`，250ms 后跑 `/api/run/stream` 详情 `/408/`。

| 指标 | 基线（单跑） | 40 封面洪峰 |
|---|---|---|
| `/api/run` detail | **2582ms · 1050 章 · tocError=""** | — |
| `/api/run/stream` info | 1022ms | **755ms** |
| `/api/run/stream` done | 1917ms · **1050 章** | **1634ms · 1050 章 · tocError=""** |
| 封面 `/api/proxy` | — | **40/40 200**；P50 **4406ms**，P95 **7737ms**，max **7999ms** |
| `cover-decode` 累计 | — | 40 次 / **2ms**（本机封面无解密，不等于用户侧哔咔 40 张解密） |

页面/请求时序（逐行时间戳日志）：

```
02:32:15.397 [req] GET https://www.suduguu.com/408/
02:32:17.141 [toc] els=999                     ← 页1 抓取+解析 1.744s
02:32:17.672 [toc] 999 章目录 0.53s
02:32:17.684 [req] GET https://www.suduguu.com/408/p-2.html#dir   ← 页2 发出
02:32:17.923 [toc] els=51                      ← 页2 抓取+解析 239ms
（第二遍：0.99s 抓页1 / 0.62s 求值 / 249ms 页2；第三遍：0.76s / 页2 21.083 发出）
```

**结论：真实站点 + 封面洪峰没有复现 999**，页 2 每次都发出且采到 51 章（1050）。用户侧的差异在「主线程冻结」（#767 已取证），不在封面本身。

---

## 3. MOCK768：精确复现 999（60s 预算）

临时库副本新增源 `https___mock768`（仅副本，不动真实库）：

- 页 1：`/book?d=55000` → 999 章 + `<a class="next" href="/p2?d=7000">`
- 页 2：`/p2?d=7000` → 51 章（**故意 7s**）

结果（`/api/run/stream`）：

```
info  @ 55431ms
done  @ 60351ms · chapters = 999
tocError = "下一页抓取失败：http://127.0.0.1:3732/p2?d=7000（Error: 请求超时（>4338ms））"
```

- 页 2 **确实发出**（`tocError` 里带完整 URL），但只拿到 **4338ms** 的预算 ⇒ 超时；
- `4338ms` 正是「60s − 已用 55.66s」，与 `requestTimeout` 按 `deadlineAt` 裁剪的算法一致；
- 旧代码在这里 `catch → break`，用户只会看到 **999**（与现场一模一样）。

---

## 4. 根因判定

| 环节 | 事实 | 位置 |
|---|---|---|
| 动作硬预算 **60s** | `HubOptions.timeoutMs` 默认 60s；`ctx.signal = AbortSignal.timeout(60s)`、`deadlineAt = now + 60s` | `hub.ts:513`、`hub.ts:1143-1145` |
| 每请求按剩余预算裁剪 | `requestTimeout(ctx)` = `min(60s, deadlineAt - now)`，下限 1s | `engine.ts` `requestTimeout` |
| 页 1 冻结吃掉预算 | 现场 `[toc] 999 章目录 30.54s / 57.13s`；`stall 5015ms / recover 33324ms` | `data/server.log` / `data/stall-report.log`（#767 §4） |
| 页 2 被压到 ≤4s ⇒ 超时 | 真实页 2 仅 292ms，但冻结期/预算尾部会超时 | 现场 + MOCK768 |
| **静默丢页 2** | 旧 `catch → break`，无日志、无标记，`done` 仍是成功 | 本轮已修（`tocWarn`/`tocError`） |

**根因归属（#767 基础上收敛）：**

- 规则：**0%**（`nextTocUrl` 正常）
- 引擎多页语义：**0%**（页 2 能发、能采）
- 站点：**0%**（直连 6× 69157B、页 2 292ms）
- 我们侧：**100%** = 「页 1 主线程冻结（#477）」+「60s 预算把页 2 压成超时」+「失败静默」

### 是否需要在页 2 前检查 `aborted`？

**不需要新增检查。** `ctx.signal` 触发的中断会让 `fetchPage` 抛错，本轮已把它写进 `tocError`；提前 `if (aborted) break` 反而会少掉一条「为什么没页 2」的原因。若希望前端明确提示，消费 `tocError` 即可。

---

## 5. 测试 / 构建

| 项 | 结果 |
|---|---|
| `pnpm --filter @yuedu/engine-legado test` | **314 / 314 pass · 0 fail · 0 cancelled** |
| `pnpm --filter @yuedu/engine-legado typecheck` | 通过（`tsc --noEmit` 无输出） |
| `pnpm --filter @yuedu/desktop build:server` | server-bundle **20,688,190 B** · dom-worker **13,019,907 B** · batch-child **18,440,301 B** |

---

## 6. 提交号

- 本轮改动 + 本报告 + 3 个探针同一提交（`#768`），见 `git log` 最近一条。
- 未 amend、未 push；只按路径显式 add。

---

## 7. 用户侧动作

1. 重新拉一次详情（新 bundle）。若再遇到截断，**日志里必有**：
   `后续目录页失败，已返回已解析章节（目录可能不全）：下一页抓取失败：…（请求超时（>Nms））`
   以及返回体的 `tocError`。
2. 若 UI 仍只显示 999 且没有任何提示：说明前端还没消费 `tocError`（当前只在目录为空时展示）；**界面侧下一步**是把非空目录的 `tocError` 显示成一条黄色提示（本轮按约定没动 UI）。
3. 要彻底消除截断，二选一（需另开轮次）：
   - **把 `timeoutMs` 60s 与 `runTimeoutMs` 120s 对齐**（或详情目录单独放宽），让页 2 有足够预算；
   - 或把页 2 抓取**提前到页 1 求值之前**（页 1 解析出 `nextTocUrl` 后立刻并发抓页 2，再一起求值）。两者都改变行为，未在本轮实施。
4. `#477` 的冻结触发源仍是未知项（机器级/进程级），继续按 backlog 观察口径记录。

---

## 8. 仍未知

1. **真实站点 40 封面路径没有复现 999**（1050/1.6s）。MOCK768 证明的是「预算被吃光 → 页 2 超时 → 999」这条因果链，不是用户机器上冻结的触发源。
2. 现场 `[toc] 15.46s` 那次为何也只见 999：15.46s 远未吃满 60s，可能是该次页 2 未开始/被取消（日志无 `[req]` 可证）。本轮未能从旧日志唯一判定。
3. UI 是否展示 `tocError`（非空目录目前不展示）；需要界面侧一轮小改。
4. 哔咔 40 张封面的**真实解密 CPU** 未复现（临时库无哔咔封面，`cover-decode` 仅 2ms），因此「封面洪峰本身是否足以冻结主线程」未证实；用户侧证据仍指向 #477 的机器级冻结。
