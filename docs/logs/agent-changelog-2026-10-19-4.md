# 2026-10-19（`#520` 未入书架的书籍：关闭详情页即清缓存）

## 用户口径

> 「未在书架的书籍缓存，即时或超时清理；比如从发现页打开一本书，浏览后关闭没有加入书架，
>  已经缓存的内容，30 分钟/1 小时后清理，或者随详情页关闭直接清理，哪个方便实现就执行哪个。」

选**关闭详情页直接清理**（另外两种都要定时器/额外状态）。

## 实现（`stores/reader.ts` 的 `close()`）

```ts
const closingKey = currentKey.value;
const inShelf = shelf.value.some((b) => (b.key ?? itemKey(b.sourceId, b.payload)) === closingKey);
// …复位状态…
if (closingKey && !inShelf) void clearBookCache({ key, sourceId, payload });
```

- **判定用书架键**（`key ?? itemKey(sourceId, payload)`）与当前书键比较，与书架其它逻辑同一口径；
- 在书架的书**保留**（书架有默认 20 章预取，属于「长期用」）；
- `clearBookCache` 复用 `#516` 的版本：按目录全量算键（正文 + 手动缓存）+ 删目录元数据；
- **「返回详情」（`reset()`）不触发**——只有真正关掉详情层（`close()`）才清；
- fire-and-forget：IndexedDB 清理不阻塞关闭动画。

## 取舍（已与用户确认）

立即清 ⇒ 重新打开这本**未入书架**的书要重新拉目录/正文。在书架的书完全不受影响。

## 验证

`vue-tsc` 通过；web dist 已重建（前端改动，刷新页面即可，不用重启）。
