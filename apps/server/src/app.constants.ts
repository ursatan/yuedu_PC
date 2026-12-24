/**
 * `app.ts` 的**静态常量**（R42：从 `app.ts` 原样搬移）。
 *
 * 收进来的都是**字面量**：验证窗冷却、TVBox 多仓并发的并发数、缓存条数上限、
 * 网盘蜘蛛 API 正则、ARM 加固包标记、代理默认 UA。它们与 `DATA_DIR` / 闭包状态无关，
 * 提到模块作用域不改变取值（每次 `createApp()` 结果相同）。
 *
 * ⚠️ **故意留在 `app.ts` 的常量**：
 *  · `DATA_DIR` 及其派生的所有路径（`kv.json` / `cookies.json` / `yuedu.db` …）—— 那批是
 *    `resolveDataDir` + `process.env.YUEDU_DATA_DIR ||= …` 的同一处读取点，属历史禁区；
 *  · `PORT` / `TVBOX_REPO_MAX` / `TVBOX_REPO_DEPTH` / `TVBOX_REPO_BUDGET_MS` —— 都带 `process.env`，
 *    现状是**每次 `createApp()` 重读**；提到模块作用域会变成「进程内只读一次」，
 *    那是行为变更，不算搬移。
 */

/** `#-----` 验证窗冷却：同一源在这段时间内不重复弹（原 `app.ts` 内字面量） */
export const VERIFY_POPUP_COOLDOWN_MS = 120_000;

/** 一次并发抓几个子仓库：全量并发会在慢站点上把事件循环挤住 */
export const TVBOX_REPO_CONCURRENCY = 6;

/** 子仓展开结果的内存缓存：10 分钟、最多 20 份（超出按插入序淘汰） */
export const REPO_EXPANSION_TTL_MS = 10 * 60 * 1000;
export const REPO_EXPANSION_MAX = 20;

/** 网盘蜘蛛（`csp_PanCms` / `csp_WoggSite`）的 API 名判据 */
export const PAN_SPIDER_API_RE = /^csp_(PanCms|WoggSite)$/i;

/** ARM 加固包标记：命中即隔离（PC 端无法加载 ARM32/ARM64 `.so`） */
export const ARM_ONLY_MARK = '//arm-only:wexguard ARM 加固包（仅 ARM32/ARM64 .so），PC 端无法加载';

/** `#367` 代理默认 UA（安卓手机，对齐 Legado 移动端语义）与桌面兜底 UA（蓝奏云类 WAF 补发用） */
export const PROXY_UA_MOBILE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
export const PROXY_UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
