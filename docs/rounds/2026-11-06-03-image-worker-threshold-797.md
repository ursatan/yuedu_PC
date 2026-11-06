# 2026-11-06-03 图片解密 L1↔worker 体积交叉点标定（`#759` 残留 / `#782`）

> 轮次 **797**（`node scripts/rounds-index.mjs --next` 返回 797）。只做标定，**未改任何默认值/产品代码**；提交不 push、不 amend。
> 约束：未动 `apps/desktop`、未重启 3000、未改源、未重打 exe；样本全部在 `tmp/` 隔离脚本里跑。

## 0. 结论先行

- 现有 **512KB 阈值偏低**：在 512KB 上 L1 只需 **15.9ms（纯 base64）/ 18.3ms（逐字节）**，离 `#782` 的 80ms 判据还很远；此时下移 worker 反而多付 **2.8~4.8ms** 往返。
- 实测 **80ms 交叉点**：
  - 空载（9 次中位数）：**逐字节 ≈ 2.2MB**、**纯 base64 ≈ 3.5MB**；
  - 机器有负载（首轮 5 次中位数，idle 心跳 82.8ms）：**≈ 1.0~1.2MB**。
- 建议把静态体积闸改成 **1MB**（取最坏负载的下包络；空载上界 2.2~3.5MB 写进注释）。**先不改默认值**，等确认。

## 1. 方法（为什么必须包 IIFE）

本仓 L1 求值是 `with(scope)` 顶层：**顶层 `for` 的每次变量读写都走 Proxy**。同一段 100k 次加法：

| 写法 | 实测 |
|-|-|
| `var s=0; for(...) s+=i; s`（顶层） | **2,150ms** |
| `(function(){ var s=0; for(...) s+=i; return s })()` | **10.7ms** |

差 ~200 倍。真实源规则都是「定义函数再调用」（如 `decryptCover(src){…}`，见 `data/seed/bookSource.json` 的 51漫画 AES 脚本），所以样本一律用 IIFE，否则会把「Proxy 顶层」记成解密成本，结论完全失真。

样本：

- **b64**：输入是 base64 文本（体积 S），`atob` 解码 + 逐字符转字节（纯 base64 解码）。
- **hard**：输入是二进制（体积 S），每字节与 16 字节密钥轮混合，再整段反转（模拟逐字节解密）。

每条样本跑三条路由，5/9 次取中位数：

- **L1**：`asImageStreamResult`，宿主同步 ⇒ 墙钟≈主线程阻塞。
- **worker**：`imageDecodeBindings`，墙钟含排队+计算+克隆往返。
- **transport**：worker 上只跑 `result.readAllBytes()`，纯传输（克隆入+克隆出）。

主线程阻塞：L1 直接取墙钟；worker 取 `structuredClone(bytes)` 中位数（`postMessage` 的主线程克隆成本），5ms 心跳只能分辨 ≥5ms，故 `workerBlock` 记 0~0.7ms 仅作下限。

## 2. 主表（空载，9 次中位数；`BENCH796_REPS=9`）

| 难度 | 体积 | L1 墙钟/主线程阻塞 | worker 墙钟 | worker 往返开销 | transport | clone |
|-|-|-|-|-|-|-|
| b64 | 64KB | **2.1ms** | 3.7ms | +1.5ms | 2.3ms | 0.1ms |
| b64 | 128KB | **2.8ms** | 3.8ms | +1.0ms | 1.8ms | 0.1ms |
| b64 | 256KB | **6.0ms** | 7.2ms | +1.3ms | 1.9ms | 0.2ms |
| b64 | 512KB | **15.9ms** | 18.7ms | +2.8ms | 3.7ms | 0.5ms |
| b64 | 1MB | **19.1ms** | 23.4ms | +4.3ms | 5.4ms | 0.9ms |
| b64 | 2MB | **43.3ms** | 54.7ms | +11.4ms | 9.8ms | 2.7ms |
| hard | 64KB | **3.3ms** | 5.4ms | +2.1ms | 3.5ms | 0.1ms |
| hard | 128KB | **4.9ms** | 7.2ms | +2.3ms | 2.6ms | 0.2ms |
| hard | 256KB | **10.3ms** | 11.6ms | +1.3ms | 2.8ms | 0.3ms |
| hard | 512KB | **18.3ms** | 23.1ms | +4.8ms | 3.1ms | 0.3ms |
| hard | 1MB | **32.9ms** | 35.6ms | +2.7ms | 6.0ms | 1.3ms |
| hard | 2MB | **71.5ms** | 75.0ms | +3.4ms | 11.4ms | 1.6ms |

要点：

- **墙钟上 worker 没有一次赢**：任何体积都是 `worker = L1 + 1~11ms`。worker 的价值只在「主线程不阻塞」，不在单张更快。
- 2MB 时 L1 阻塞 43.3/71.5ms，worker 主线程只阻塞 **≤2.7ms（clone）**；这是唯一明确的收益。
- 512KB 时 L1 只有 15.9/18.3ms，worker 却多付 2.8/4.8ms，且主线程只省十几毫秒 ⇒ **不划算**。

### 80ms 交叉点（按空载斜率外推）

| 难度 | 2MB L1 | 每 MB 增量 | 80ms 位置 |
|-|-|-|-|
| b64 | 43.3ms | ≈24.2ms/MB（1MB→2MB） | **≈3.5MB** |
| hard | 71.5ms | ≈38.6ms/MB（1MB→2MB） | **≈2.2MB** |

## 3. 负载轮（5 次中位数，说明下限）

同一脚本第一次跑时机器有其它负载（`idleMaxGap=82.8ms`、transport 波动 32~131ms），同一批样本明显变慢：

| 难度 | 512KB L1/worker | 1MB L1/worker | 2MB L1/worker |
|-|-|-|-|
| b64 | 23.0 / 105.6ms | 59.6 / 150.0ms | 277.1 / 373.3ms |
| hard | 47.2 / 110.2ms | **82.9 / 107.8ms** | 136.7 / 198.4ms |

负载下 **1MB hard 已越过 80ms**，b64 约 1.2MB。故「1MB」是**最坏负载也不晚于 80ms** 的下包络；「2.2~3.5MB」是空载上界。两者都远大于 512KB。

## 4. 现有 512KB 是偏高还是偏低？

**偏低**，且不是一点点：

- 512KB 样本 L1 仅 15.9/18.3ms（空载）或 23.0/47.2ms（负载），全部低于 80ms 判据；
- 实测要下移，逐字节样本至少 **1MB**（负载）/ **2.2MB**（空载），base64 样本还要更大；
- 现有注释「51漫画平均 144KB、P95 30ms ⇒ 512KB」把「真实封面都远小于阈值」当成了「阈值附近也值得」，缺了「阈值点上 L1 到底多慢」这一半数据。

## 5. 改法（仅方案，未改默认值）

- 位置：[image-bytes.ts](file:///f:/yuedu_PC/packages/core/src/selector/image-bytes.ts#L259-L260) 的 `IMAGE_WORKER_SIZE_THRESHOLD`。
- 改法：`512 * 1024` → **`1024 * 1024`**，并把注释改成「实测：512KB L1 15.9/18.3ms；80ms 交叉 1MB（负载）~2.2/3.5MB（空载）；取 1MB 为最坏负载下包络」。
- 不改 `IMAGE_WORKER_SLOW_MS = 80`，不改 `#782` 探测流程。

### 影响面

| 档位 | 影响 |
|-|-|
| `auto`（默认） | **已被判 fast 的规则**在 512KB~1MB 之间回 L1（实测 16~33ms）；≥1MB 仍强制 worker。慢规则、冷规则首图探测不变。 |
| `#782` 冷规则探测 | 逻辑不变：首图仍 worker 取样，往返 ≥80ms 记 slow、<80ms 记 fast。变化只是 fast 规则少被大图闸强制下移。 |
| `YUEDU_IMAGE_DECODE_WORKER=on` | 不变：所有图仍 worker（不看体积）。 |
| `=off` | 不变：所有图仍 L1。 |
| 风险 | 某个「被判 fast」的规则若在 1MB 上真实 L1 >80ms，会先阻塞一次；`recordImageDecodeL1Cost` 会把它转 slow，后续走 worker。最坏一次 ≤ 我们负载轮的 1MB 值（~83ms）。 |
| 真实源 | 51漫画 40 张平均 144KB、P95 30ms，远低于 1MB ⇒ 该源行为不变。 |

## 6. 复现

```powershell
$env:BENCH796_REPS='9'; npx tsx tmp/bench-796.ts
```

脚本在 `tmp/bench-796.ts`（隔离，不写库）；L1/worker 均走真实 `createHybridJsEvaluator` + `createWorkerSandboxPool`，没有另造解码器。
