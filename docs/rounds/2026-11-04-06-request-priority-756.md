# 2026-11-04-06 · `#756` C 请求优先级兜底：先测后改，只补一条漏登记的交互路由

**性质**：交互请求与图片解密/后台任务并发时的**主线程优先级**缺口（不是连接池/队列饥饿）。
**编号**：`node scripts/rounds-index.mjs --next` 返回 `756`（`git log` 自查：755 已被 `2026-11-04-05-switch-audit-755` 占用）。
**前置**：`#747` 已做 `/api/proxy` 图片体 10s `BODY_DEADLINE`、图片解密串行闸、`/api/run` 在飞时暂停解密；
用户仍观察到 `detail(stream)` 8~9s、`[toc]` 5~11s。

---

## 1. 结论：是否存在优先级饥饿？

**存在，但口径很窄**：只有 `/api/run/stream`（前端点详情实际走的路径）没有登记 `#747` 的前台在飞，
导致图片同步解密不让路；`/api/run` 已被 `#747` 覆盖，后台批处理/巡检未造成饥饿。

| 场景 | 是否饥饿 | 证据 |
|-|-|-|
| 40 张「300ms 同步解密」图 + `/api/run`（详情） | **否**（`#747` 已覆盖） | 1.1~2.4s，与基线同量级 |
| 40 张同上 + `/api/run/stream`（流式详情） | **是** | 6.8~8.4s，基线 0.8~1.0s |
| 40 张**真实七猫封面** + 详情 | **否** | 封面几乎无同步解密（`cover-decode` 80 次合计 6ms），详情 1.3~1.6s |
| 批处理 20 源 + 详情 | **否** | 详情 1785/2244ms（B1 子进程独立网络栈） |
| 巡检 + 详情 | **否** | 详情 1936ms、巡检 1947ms |
| 40 张图 + `toc` 动作 | 不可测 | core 无 `toc` 动作（`UNSUPPORTED_ACTION@validate: toc`），目录包含在 `detail.chapters`，故用 1612 章 detail 代替 |

> 用户看到的 `detail(stream) 8~9s` / `[toc] 5~11s` 主要来自**源站接口与目录生成**（与任务描述一致）；
> 其中「8~9s」的那条在**有同步图片解密规则的源**上确实被图片解密放大，需修；真实七猫封面不触发这条。

---

## 2. 量化方法与前后数字

### 2.1 受控实验（隔离变量）

- 本地 1612 章目录页 + 本地图床（端口 3664，每轮 URL 带 nonce 绕开封面缓存）；
- 图源 `test://decode-slow`：`coverDecodeJs` 为 300ms 同步忙等（模拟重解密规则）；
- 两组：`/api/run` 与 `/api/run/stream`，每档 2 轮；无公网噪声；`YUEDU_DOCTOR_PATROL=0`。

**修前**（仅 `#747`，流式详情未登记前台）：

| 并发图 | `/api/run` 详情 | `/api/run/stream` 详情 | 图片失败 | 主线程阻塞 |
|-|-|-|-|-|
| 0（基线） | 2096 / 1585ms | **968 / 835ms** | — | — |
| 8 | 1358 / 1487ms | **2909 / 2891ms** | 0/8 | `cover-decode` 累计 9.7s，单次 max 334ms |
| 24 | 1656 / 857ms | **7752 / 7011ms** | 0/24 | 累计 38.7s |
| 40 | 2419 / 1118ms | **6798 / 8388ms** | 0/40 | 累计 86.9s（n=288） |

**修后**（三条交互路由都登记前台，解密让路）：

| 并发图 | `/api/run` 详情 | `/api/run/stream` 详情 | 图片失败 | stall |
|-|-|-|-|-|
| 0（基线） | 2042 / 1289ms | 944 / 923ms | — | 空 |
| 8 | 1655 / 971ms | **948 / 960ms** | 0/8 | 空 |
| 24 | 976 / 1910ms | **1030 / 946ms** | 0/24 | 空 |
| 40 | 847 / 884ms | **816 / 850ms** | 0/40 | 空 |

`/api/diag.priority`（修后一次全档实验结束）：

```json
{"busy":0,"peak":1,"decode":{"queue":0,"peakQueue":9,"runs":90,"deferred":8,"deferredMs":4108}}
```

`deferredMs=4108` 表示有 8 次解密因交互请求在飞被推迟、累计让路 4.1s；空闲时这些值全为 0。

### 2.2 真实七猫源（`api-bc.wtzw.com`，bookId 1784832，1612 章 + 40 张真实封面）

| 指标 | 修前 | 修后 |
|-|-|-|
| 基线 detail（`/api/run`，无洪峰） | 2458 / 1501ms | 未单独复测（该源无同步解密，改动不触及此路径） |
| 基线 stream（无洪峰） | 1548 / 1413ms | 同上 |
| 40 封面 + detail（`/api/run`） | 1380 / 1596ms | **1556ms** |
| 40 封面 + stream | —（修前未测该组合） | **1297ms** |
| 封面成功 | 40/40 | 40/40（run）、40/40（stream） |
| 封面 P50 / P95 | 4493~4926 / 7638~8027ms | 4251~4466 / 7643~7728ms |
| 域名熔断 | 0 | `open=0, trips=0` |
| `cover-decode` | 几乎为 0（40 张合计 3~14ms） | n=80 合计 6ms、max 1ms |

结论：真实七猫封面洪水下**详情没有饥饿**（封面本身不跑重解密），新旧代码同量级；
本次修复只对「有同步解密规则的源」产生可感知变化。

### 2.3 后台任务

| 场景（真实七猫源） | 交互 detail | 后台任务 | 图像/网络峰值 | stall |
|-|-|-|-|-|
| 批处理 20 源 + detail #1 | 1785ms | 46.9s · done | netPeak 8 | 无新增 |
| 批处理 20 源 + detail #2 | 2244ms | 65.6s · done | netPeak 8 | 无新增 |
| 巡检 + detail | 1936ms | 巡检 1947ms | netPeak 8 | 无新增 |

B1 批处理在**独立子进程**里跑，共用的是源站/线路而不是主进程事件循环；网络层本来就有
`semaphore`（high/low）与 `traffic`（proxy 走 low 池）。**没有为后台再加队列/开关。**

---

## 3. 根因与最小修法

**根因**：`#747` 的图片解密让路只认 `/api/run` 维护的 `foregroundBusy`；前端详情实际走 `/api/run/stream`
（SSE），这条路径在飞时 `foregroundBusy` 仍为 0 ⇒ 300ms 同步解密块连续占住主线程 ⇒ 流式详情的解析推进被挤掉。

**修法（只补漏，不新建调度体系）**：

| 文件 | 改动 |
|-|-|
| `apps/server/src/foreground-gate.ts`（新增） | 把 `foregroundBusy` 升级为可观测闸：`enter/leave`、`waitIdle(maxMs)`（默认封顶 5s）、解密队列/执行/让路计数、`snapshot/resetCounters` |
| `apps/server/src/index.ts` | `/api/run/stream`、`/api/aggregate/search` 与 `/api/run` 一样成对 `enter/leave`；`queuedDecodeImage` 改为 `waitIdle()` 并记账；`/api/diag` 新增 `priority`，`?reset=1` 清计数 |
| `apps/server/src/__tests__/foreground-priority-756.test.ts`（新增） | 回归锁：闸行为 + 三条路由接线 + diag 暴露 + reset |

**明确没有做的事**：

- 没有新增环境变量/开关（默认行为不变）；
- 没有新增队列或预留连接槽位；网络层 high/low（`#200`）与 `/api/proxy` 10s 体预算（`#747`）原样保留；
- 没有回退 `#424` 流式（`/api/proxy` 仍收到响应头即返回），没有改正文/文本/HLS 通路；
- 批处理/巡检调度未改动。

**空闲时零变化**：`busy=0` 时 `waitIdle()` 立即返回 0，解密链等价于原实现（仅多一次计数与 `setImmediate`）；
`/api/diag.priority` 在空闲时全为 0。**有界**：每次解密最多等 5s 即放行，队列仍是串行链，不会无限排队。

---

## 4. 功能验证

1. 受控实验：40 张 300ms 同步解密图 + 流式详情 **6.8~8.4s → 0.82~0.85s**，48/48 图片成功、stall 空；
2. 真实七猫：`detail` 1.3~1.6s、40/40 封面、`breakers.open=0`、`priority.deferred=2`（说明让路真的发生）；
3. `/api/diag?reset=1` 能把 `priority` 计数清零；空闲时 `busy/peak/decode.*` 全 0；
4. 未出现 180s 挂起、域名熔断或 stall 新增。

> 受控实验早期出现过一次 24 图 + stream 180s 超时，归因是实验环境抖动（data756 启动时书架后台刷新 + 并发测试），
> 清空书架、干净重启后同配置复测 24/24、0 失败；不是代码回归。

---

## 5. 测试

| 套件 | 结果 |
|-|-|
| `pnpm -r typecheck` | 8/8 workspace 全绿 |
| `pnpm --filter @yuedu/server test` | **207/207 通过**，0 失败（56.3s） |
| `tsx --test apps/server/src/__tests__/foreground-priority-756.test.ts` | **5/5 通过**（0.59s） |

产物重打（`node apps/desktop/build-server.mjs`，总耗时 **6.75s**）：

| 产物 | 字节 | 大小 |
|-|-|-|
| `apps/desktop/server-bundle.mjs` | 20,348,600 | 19.4MB |
| `apps/desktop/dom-worker.mjs` | 12,698,177 | 12.1MB |
| `apps/desktop/batch-child.mjs` | 18,103,056 | 17.2MB |

（`server-bundle.mjs` 等产物在仓库中被忽略，未纳入提交。）

---

## 6. 改动文件与提交

| 文件 | 说明 |
|-|-|
| `apps/server/src/foreground-gate.ts` | 新增，可观测前台闸 |
| `apps/server/src/index.ts` | 三条交互路由接线 + 解密让路记账 + diag |
| `apps/server/src/__tests__/foreground-priority-756.test.ts` | 新增回归锁 |
| `docs/rounds/2026-11-04-06-request-priority-756.md` | 本文件 |

代码提交：`6b8a0aa`（`perf(server): #756 交互优先级闸补齐流式详情/聚合搜索（默认行为不变）`）。
未 amend、未 push；未改 `data/yuedu.db`、未改 `docs/live/backlog.md`。

---

## 7. 用户侧动作

1. **重启服务端/桌面端**（让新的 `server-bundle.mjs` 生效）；
2. 浏览器 **Ctrl+F5** 硬刷；
3. 无需任何新配置/新开关，默认行为保持现状；
4. 可感知变化：**有同步解密规则的源**在封面洪水下，流式详情不再被拖到 8~9s（回到 1s 量级），
   代价是图片解密被推迟（单次最多 5s，期间显示占位图）；无此类规则的源（如七猫）观感基本不变；
5. 排查入口：`/api/diag` 的 `priority.peak / decode.deferred / decode.deferredMs`；`?reset=1` 清零。

---

## 8. backlog 建议（仅记录，不改 `docs/live/backlog.md`）

- 图片解密最终应下移到 worker/子线程（`#747` 的串行+让路是止损；单张最坏仍可占住主线程一拍）；
- 可按源设解密预算（单张 >1s 的源改走 worker 或跳过解密回原图）；
- `/api/diag.priority` 可在设置页「诊断」里展示，便于用户自查是否发生让路。
</content>
