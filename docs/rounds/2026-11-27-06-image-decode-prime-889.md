# `#889` 图片解密入口的同类顺序问题：先 prime jsLib 再建 env

> 用户 2026-11-27：「查下 `engine.ts` 5213 那条，开号修」。`#887` 修的是 `login()` 里
> `makeEnv` 早于 `primeJsLibCached`；这是**同一个病根的另一处入口**（图片二次解密的 `runDecode`）。

## 1. 体检结论：机制相同，但当前语料不触发

`engine.ts:5213`（`runDecode` 里每次重跑都 `makeEnv`）：

```ts
const libText = String(rule.jsLib ?? '');
const runDecode = async (useWorker: boolean, probe = false) => {
  const env = makeEnv(ctx, rule.bookSourceUrl, rule.jsLib, rule);   // ← 这里 resolveLib 可能同步 curl
  …
```

- `decodeImage` 由 **`hub.decodeImage`** 调用，而那里每次都是 `makeContext(sourceId)` **新建 ctx**
  （不经过任何 action）⇒ 冷进程里第一件事若是刷封面，`jsLibCache` 是冷的，`resolveLib` 的
  同步 curl 兜底（≤8s/库）就会压在主线程 —— 与 `#887` 的登录路径**机制完全一致**。
- 但**同步 curl 只对「远程 URL 形态的 jsLib」发生**（内联 JS 的 jsLib 不走网络）。
  本机 847 个源实测：

| 统计 | 数量 |
|---|---|
| 有 `coverDecodeJs`（要解密封面） | **14** |
| 有 `jsLib` | **146** |
| 两者都有 | **2**（🥝猕猴桃漫画 / 野果短剧）—— 但这两个的 `jsLib` **都是内联 JS**，不是 URL |
| 既有解密又要远程 jsLib | **0** |

⇒ 在当前语料下**不会**真的打出 5s stall；这是**潜伏缺陷**（换成 url 形态 jsLib 的源立刻复现）。
本轮按「同类病根一起收口」修，属防御性一致化，不是「已发生的故障」。

## 2. 改动（两处，都是入口处加一次异步 prime）

| 文件 | 位置 | 改动 |
|---|---|---|
| `packages/engine-legado/src/engine.ts` | `decodeImage()`（`spec` 判空之后） | `await primeJsLibCached(ctx, rule.jsLib);` |
| `packages/engine-rss/src/engine.ts` | `decodeImage()`（`coverDecodeJs` 判空之后） | `await primeJsLib(ctx, rule);` |

- prime 是**幂等且便宜**的：`jsLibUrls()` 取不到 URL（内联 JS / 无 jsLib）时直接返回；
  已有缓存时命中内存/落盘，不发请求。所以对 14 个解密源的实际开销 ≈ 0。
- 不改变解密语义：`result`/`src` 绑定、worker/L1 分流、失败回原图全都不动。

## 3. 验证

- `packages/engine-legado`：**302/302**
- `packages/engine-rss`：**143/143**
- `tsc`（两包）干净
- **未能复现该路径**（无匹配源，见 §1 表格）⇒ 本轮不给「stall 前后数字」，
  只给「同类机制已在两个入口收口 + 测试全绿」。这一点如实记，不拿 `#887` 的数字冒充。

## 4. 残留（不修，登记）

- `engine.ts` 里其余 `makeEnv` 调用点（`2608`/`3874`/`5213`/`5376`/`5392`/`5775`）已逐个核对：
  除 5213 外，其余都在 `primeSourceState` + `primeJsLibCached` **之后**（`5213` 现已补）。
- 同步 curl 兜底本身仍在（`#607` 的设计：prime 没跑到时的最后保险）。它依旧是最坏 8s/库，
  如有需要再单独立项做「兜底也改异步 / 限时更短」。
