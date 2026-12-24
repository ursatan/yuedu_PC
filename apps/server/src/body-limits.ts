/**
 * R23 `SRV-08` **请求体上限（按路由分档）**。
 *
 * 改前：全局 `bodyLimit = 256MB` —— 普通 JSON 端点（改个开关、查个词）也能收 256MB，
 * 一个畸形请求就能把内存顶上去；而这个上限本来只是为大源合集（20~30MB 粘贴/上传）开的。
 *
 * 现在两档：
 *  · `BODY_LIMIT_DEFAULT`（16MB）：全局默认，覆盖所有普通端点；
 *  · `BODY_LIMIT_BULK`（64MB）：**只有**「导入源」与「备份恢复」两条链路（见下），
 *    30MB 的源合集仍能进，同时留出 2 倍余量给带转义/多字段的请求体。
 *
 * 放独立文件而不是写在 `app.ts`：路由模块（`routes/sources/import.ts`、`routes/storage/backup.ts`）
 * 与测试都要用同一个数 —— 三处各写一遍必然漂移。
 */
export const BODY_LIMIT_DEFAULT = 16 * 1024 * 1024;

/**
 * 大请求体白名单：
 *  · `POST /api/sources/import-preview`、`/import-preview-job`、`/api/sources/import`（源合集粘贴/上传）
 *  · `POST /api/backup/inspect`、`/apply`、`/export`（备份 ZIP 的路径/选项与恢复输入）
 * 路径与注册顺序本轮不动，只是在各路由的 options 上单独抬高。
 */
export const BODY_LIMIT_BULK = 64 * 1024 * 1024;

/**
 * 本地书导入上限（`POST /api/local-books/import` 与 `/import-archive`）。
 *
 * 为什么单独一档、且必须是 256MB：桌面端（`apps/desktop/desktop-lib.js` 的 `MAX_BOOK_BYTES`）
 * 先按同一个数拦本地文件，再把原始字节 PUT 到这两条路由 —— 两边必须同值，否则会出现
 * 「桌面放行、服务端 413」。这条判据由 `apps/desktop/tests/desktop-lib.test.mjs` 锁住
 * （它读本文件的 `BODY_LIMIT_LOCAL_BOOK`，并断言两条路由都显式用了它）：
 * **改这里就必须同步改 `MAX_BOOK_BYTES`**，反之亦然。
 */
export const BODY_LIMIT_LOCAL_BOOK = 256 * 1024 * 1024;
