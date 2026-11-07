# `#834` 漫画阅读：客户端图片队列（预取 / 并发 / 占位 / 重试）

> 来源：任务 4「漫画阅读优化」；调研结论见
> [`../ref/2026-11-07-reader-pagination-scroll-comic-research.md`](../ref/2026-11-07-reader-pagination-scroll-comic-research.md) Q4。
> 只改阅读前端：`ReaderOverlay.vue` + 新增 `utils/comic-image-queue.ts`（不碰 server / desktop / 设置页）。

## 1. 改前现状（先摸清再改）

`kind=image` / `isComic` 走 `div.rd-content.rd-comic`：

- 每张图是裸 `<img loading="lazy" decoding="async">`，**预取距离由浏览器决定**（约 1 屏）；
- **没有并发闸**：一话几十张同时排队，浏览器同源 6 连接 + 服务端 `maxPerHost=2`
  （`packages/core/src/net/index.ts:197`）互相堵；
- 占位高度写死 `min-height: 240px` ⇒ 长图真实高 2000px+，加载完成把下面所有图往下顶；
- 失败只有「代理 → 直连」一次回退 + **手动**「↻ 重新加载」，没有自动退避重试；
- 进度按 `.rd-comic img` 数，图片没挂载就漏计。

## 2. 本轮改动

| 文件 | 改了什么 |
|-|-|
| `apps/web/src/utils/comic-image-queue.ts`（新） | 独立图片队列：在飞 ≤3、候选地址轮换、失败退避重试、单发超时、abort、宽高回传 |
| `apps/web/tests/comic-image-queue-834.test.ts`（新） | 6 条回归锁：并发上限 / 去重 / 退避换源 / 终态 err / reset abort / 状态回报 |
| `apps/web/src/components/ReaderOverlay.vue` | 漫画分支接入队列 + `IntersectionObserver` 预取 + 宽高比占位 + 重试；进度改按占位容器计数 |

几何/行为口径：

| 项 | 值 | 说明 |
|-|-|-|
| 预取窗口 | 视口上下各 **2 屏** | `rootMargin: '200% 0px 200% 0px'`，root = `.se-body` |
| 并发上限 | **3** | 客户端闸门；**不改服务端全局 per-host**（正文/封面共享配额） |
| 候选顺序 | 代理 → 直连 → 代理 `retry=1&_r=1` | 直连是原 `imgOverride` 回退语义；最后一发打掉缓存 |
| 退避 | 600ms / 1800ms | 两发重试；期间**不占并发槽**（定时器排队） |
| 单发超时 | 12s | 服务端图片头/体各 10s，留 2s 余量 |
| 占位比例 | 预取后 `aspectRatio = w / h`；未知时 `2 / 3` | 长图 `width:100%; height:auto`，不裁切 |
| DOM `<img>` | 仅 `ok` 时挂载 | 预取已进缓存（代理回 `max-age=3600`），不二次下载 |
| 错误 | 全候选失败 ⇒ `err` +「↻ 重新加载」 | 手动重试从第一个候选重来 |

两个时序坑（代码里已注释）：

1. **换章必须 `reset()` 而不是 `cancelAll()`**：后者保留状态表，勾住 `loading` 的图重开后会被去重掉，
   永远不再发请求；
2. **进度必须按 `.rd-imgwrap` 计**：只有 ok 的图才挂 `<img>`，按 img 数会把「读到第几张」算小。

## 3. 验证（数字）

### 3.1 单测

`pnpm --filter @yuedu/web test` ⇒ **665/665 通过**（原 659 + 本轮 6）。

### 3.2 浏览器探针

`node tmp/probe834-comic.mjs`（CDP + 真构建产物 + `Fetch` 请求拦截；12 张合成图，180ms 人为延迟）：

| # | 断言 | 实测 |
|-|-|-|
| ① | 首屏只请求预取窗口内的图，DOM 只挂 ok 图 | 12 个占位 / 网络请求 **3** / 挂 `<img>` **3** |
| ② | 在飞峰值 ≤3 | **2**（该布局没把队列压满；上限由单测精确锁 3） |
| ③ | 占位宽高比 = 真实像素比 | `200 / 240`、`200 / 300`、`200 / 320`（宽 839 ⇒ 高 1007/1259/1342） |
| ④ | 逐屏滚动后 11 ok + 1 err | 1.74s 内 `ok=11 / err=1`；章高 23551px |
| ④b | 坏图重试 2 次后成功 | 第 6 张 **3 发**（2 失败 + 1 成功） |
| ⑤ | 预取成功后 DOM `<img>` 不重复下载 | 其余每张 **1 发**；坏图 3 发、手动重试那张 4 发 |
| ⑥ | 点「重新加载」恢复 | 209ms 后 `ok=12 / err=0` |
| — | Vue 错误 | **0** |

结论：**ALL PASS**。

## 4. 门禁

| 项 | 结果 |
|-|-|
| `pnpm --filter @yuedu/web typecheck` | ✅ 0 错 |
| `pnpm --filter @yuedu/web build` | ✅（刷新 3000 预览产物；未重启 3000、未打包） |
| `pnpm --filter @yuedu/web test` | ✅ 665/665 |
| `pnpm check:docs` | ✅ 0 超标 |

## 5. 测不到 / 未做（如实标注）

- **真机慢图**：探针用 180ms 延迟模拟，没有复现用户「8~10s 超时」的真实源；
  退避能否把「慢但会成功」的图救回来，需实机再看。
- **服务端 per-host 配额**：本轮**没有改** `maxPerHost=2`（调研 Q4 明确要求先确认源站不限流、
  且只对图片单独设闸，做完回报再定）。所以漫画图的**总带宽上限仍在服务端**，客户端只负责不添乱。
- **`SINGLE` / `TEXT` 模式**：探针只跑 `imageStyle=FULL`（竖排长条）；`SINGLE` 的吸附与
  `TEXT` 的纯文本占位只做了 CSS/代码层调整，未跑自动化。
- **上游漫画专用交互**：`FULL`（连续长条）/ `SINGLE`（分页）/ `TEXT` 已对齐上游三档；
  **双击 1x↔3x 缩放**未做（需要新的缩放/平移模型，且与翻页手势耦合），
  相邻三章拼成扁平图片列表也未做（漫画跨章不在本轮范围）。
- **真实代理解密**：探针的图片 URL 未带源 `sid` 解密链（用合成 SVG 拦截），
  `imageDecode` / 防盗链 Referer 的真实链路未覆盖。
