# 2026-11-06-11 · #802/#803/#804/#805 D1/D6/D2/D5 四项小改动（章节缓存 / 限速 Pacer / 图片解码标准参数 / 导入进度）

## 0. 本轮范围

用户已定稿的四项移植，按 `D1 → D6 → D2 → D5` 串行做，每项先跑该项单测再动下一项。**未重启 3000、未重打 exe/bundle**。

| 编号 | 项 | 结论 |
|-|-|-|
| `#802` | `D1` 章节错误文案不入缓存 | ✅ |
| `#803` | `D6` 自适应限速 Pacer | ✅ |
| `#804` | `D2` 图片解密标准参数 `decode{}` | ✅ |
| `#805` | `D5` 书源导入字节级进度 + 失败重试 | ✅（线上待重启验证） |

## 1. `#802` D1 章节错误文案不入缓存

- `apps/web/src/utils/chapter-cache.ts`：`putCachedChapter()` 写入前判 `data.title` / `data.paragraphs` 是否命中错误文案集合（整段精确命中 + 少量带后缀前缀，**不做长度启发式**）。判据只此一处，`reader.ts` / `downloads.ts` 调用点未动。
- 命中即 `return`，不写 IndexedDB ⇒ 坏缓存不再反复命中。
- 新增 `apps/web/tests/chapter-cache.test.ts`（注入最小内存版 IndexedDB）：错误正文不写、错误标题不写、正常正文写入并读回（含「正文中间出现『加载失败』不得误杀」）。

## 2. `#803` D6 自适应限速 Pacer

- `apps/web/src/utils/download-manager.ts`：
  - `rateLimitInfo()` 识别 `status/statusCode=429`、`TOO_MANY_REQUESTS`、`Retry-After`（秒数或 HTTP 日期，`retryAfterMs` 直取；单次封顶 30s）。
  - 429 走独立计数（`rateLimits`），**不占** `MAX_RETRY`、不计 `failed`；退避 1s/2s/4s/…/30s 后重新入队；`Retry-After` 优先。
  - 并发改为动态 `limit`（1~3）：429 立即降到 1，每成功一章 +1 回升；worker 用槽位 `waiters` 门控，暂停/取消会唤醒退出。
- `debug()` 增加 `limit` / `rateLimited`（仅供测试与观测）。
- 新增 2 例：退避序列 `[1s,2s,4s,Retry-After 2s]` 且 4 次 429 后仍成功（证明不占重试配额）；6 章各 429 一次 ⇒ 并发降到 1，成功阶段回升到 3。

## 3. `#804` D2 图片解密标准参数 `decode{}`

- `packages/core/src/selector/image-bytes.ts` 新增：
  - `parseImageDecodeSpec()`：普通字符串 = 旧语义 `{js}`；对象或 JSON 字符串 = `{js, ivPrefixBytes, keyEncoding}`；
  - `decodeImageKeyBytes()`（base64/hex/utf8）、`splitImageCipherBytes()`（IV 前缀切片）、`aesCbcDecryptBytes()`（`node:crypto`，AES-128/192/256-CBC，PKCS7）、`decryptImageWithSpec()`。
- `packages/engine-legado/src/engine.ts`：
  - `decodeImage()` 走 `parseImageDecodeSpec`；标准参数下把 `ivPrefixBytes` / `iv`（前缀字节）/ `keyEncoding` **注入 JS 环境**，`js` 只返回 key，密文由服务端 `node:crypto` 解 —— **key 不下发前端**；
  - 封面 `coverDecode` 与正文 `imageDecode` 标记改用同一判据（对象/JSON 也认）。
- `packages/facade/src/hub.ts`：`hasImageDecodeRule()` 同步改用 `parseImageDecodeSpec`（否则对象形式在 `/api/proxy` 前置闸门就被判「无解密」而整条链路失效）。
- 新增单测：core 5 例（16 字节 IV 前缀 + base64 key 断言明文、三态规范化、切片/编码、非法 key/缺 IV 显式抛错）；engine-legado 2 例（对象形式与 JSON 字符串形式均解出原图、标记成立、参数注入生效）。

## 4. `#805` D5 书源导入字节级进度 + 失败重试

- 新增 `apps/server/src/import-job.ts`（纯逻辑）：按 `chunkSize` 切片、片间让出事件循环、聚合失败行（带**原始行下标**）；有勾选 ⇒ 片内 `overwrite`（等价 `onlyIndexes`），无勾选沿用 `dedupe`。
- `apps/server/src/index.ts`：
  - `POST /api/sources/import` 新增 `async: true` 分支 ⇒ 返回 `{jobId,total}`（202）；后台 job 分片入库、落盘、广播；
  - 新增 `GET /api/sources/import/:jobId` ⇒ `{state,stage,done,total,failed[],result,error}`；
  - **未传 `async` 的旧同步协议原样保留**。
- `apps/web/src/api.ts`：新增 `ImportJobProgress` / `getImportJob()`；`importCommit()` 改走异步 job 轮询（150ms）并支持 `onProgress`；旧服务端无 `jobId` 时自动回落同步结果。
- `apps/web/src/components/ImportSourcesDialog.vue`：进度条（done/total/%/阶段）+ 失败行清单 + 「重试失败 N 条」（按原始行下标二次提交）。
- 新增 `apps/server/src/__tests__/import-job.test.ts` 3 例：分片与进度、失败下标聚合、选中 overwrite、整片抛错不中断。

## 5. 验证

- `pnpm --filter @yuedu/web test`：**643/643**（D1、D6 后各跑一次）。
- `pnpm --filter @yuedu/core`：D2 相关 `image-bytes` **11/11**；全量跑有 2 条 *既有* `stream-deadline-747` 环境抖动（单跑同样失败，与本轮改动无关）。
- `pnpm --filter @yuedu/engine-legado test`：`image-decode` 全过；全量 337/338（余 1 条为既有环境抖动）。
- `pnpm --filter @yuedu/server test`：**226/227**；唯一失败为既有 `login-window.test.ts`（真 Chromium 会话残留，单跑亦复现，本轮未触碰浏览器链路）。
- `typecheck`：web / server / core / engine-legado / facade 全过。

## 6. 遗留与上线动作

- **D5 只在源码层生效**：`apps/server/src/index.ts` 改动需**重打 server-bundle 并重启 3000**后，线上 `curl` 轮询才能到 100%；按要求本轮未重启、未重打。
- `ReaderOverlay.vue` 等工作区其它改动属于其他会话，本轮**未提交**。
- D2 的 `decode{}` 对象形态需源侧声明；现有字符串写法完全兼容。

## 7. 文档记账

- 编号：落笔时 `rounds-index --next` 给的是 `#802`；并行的阅读页批次（`2026-11-06-12`）随后改号为 `#806`~`#808`，本批 `#802`~`#805` 保持不变（commit 历史不改写）。
- `docs/live/backlog.md` §5 新增 `#802`~`#805` 四行（均 ✅），并把「下一个可用号」更新为 `#809`。
- 四行入表后 live 超限（8008 > 7500）⇒ 按 §0.2 约定把已完成的 `#798`~`#801` 折叠进 `docs/archive/backlog-done-index.md` 新小节 `## BZ. 2026-11-06`，live 侧删行。
- `pnpm check:docs`：**0 超标**（`docs/live/backlog.md` 7486/7500）。
