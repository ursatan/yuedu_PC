/**
 * R88 `P2-7` **启动期环境变量校验**（手册 §10 的 P2-7；全量清单见 `docs/ref/env-inventory.md`）。
 *
 * 缺陷：拼错的值会**静默**生效 —— `PORT=abc` ⇒ `Number()` 得 `NaN` ⇒ Fastify 在 listen 期抛一个
 * 与 env 无关的错；`YUEDU_LOG_RETENTION_DAYS=7d` ⇒ 读取方 `Number()` 得 `NaN` 再被 `||` 兜成默认，
 * 用户以为改生效了；`YUEDU_DATA_DIR` 写成相对路径 ⇒ 结果随 cwd 变（桌面与 bat 的 cwd 不同）。
 *
 * 口径（**只做校验，不改任何读取点的逻辑**）：
 *  · 非法值默认 **warn + 删除该变量**（= 回落读取点自己的默认值，行为与「没设」一致）；
 *  · `YUEDU_ENV_STRICT=1` ⇒ 第一条问题就 **抛错**（fail-fast），给自建服务端/CI 用；
 *  · 只覆盖本表里的变量（`ENV_SPECS`），表外变量一律不动 —— 避免误伤用户自定义开关。
 *
 * 校验表刻意只收「语义明确且能机械判定」的项；`text` 型只判非空。
 */

export type EnvKind = 'port' | 'bool' | 'int' | 'path';

export interface EnvSpec {
  name: string;
  kind: EnvKind;
  /** `int` 允许 0（如保留期 = 全清） */
  allowZero?: boolean;
  /** `path` 型：必须是绝对路径（仅 `YUEDU_DATA_DIR` 用；相对值只 warn 不删，保留兼容） */
  requireAbsolute?: boolean;
}

/**
 * 启动期校验表（每条都在代码里有读取点；新增时同步 `docs/ref/env-inventory.md` 的 `--write`）。
 *
 * `port`：1–65535 的十进制整数；`bool`：`0` / `1`；`int`：十进制整数；`path`：非空字符串。
 */
export const ENV_SPECS: readonly EnvSpec[] = [
  { name: 'PORT', kind: 'port' },
  { name: 'YUEDU_RENDER_PORT', kind: 'port' },
  { name: 'YUEDU_ANTIBOT_DEBUG', kind: 'bool' },
  { name: 'YUEDU_ANTIBOT_REPLAY', kind: 'bool' },
  { name: 'YUEDU_BATCH_PROCESS', kind: 'bool' },
  { name: 'YUEDU_CSP', kind: 'bool' },
  { name: 'YUEDU_DEBUG_HTTP', kind: 'bool' },
  { name: 'YUEDU_DEBUG_JSDOM', kind: 'bool' },
  { name: 'YUEDU_DOCTOR_PATROL', kind: 'bool' },
  { name: 'YUEDU_ENV_STRICT', kind: 'bool' },
  { name: 'YUEDU_GUARD_V2', kind: 'bool' },
  { name: 'YUEDU_HOST_GUARD', kind: 'bool' },
  { name: 'YUEDU_JS_VM', kind: 'bool' },
  { name: 'YUEDU_LOG_SINK', kind: 'bool' },
  { name: 'YUEDU_MANAGED_BY_SHELL', kind: 'bool' },
  { name: 'YUEDU_PATROL', kind: 'bool' },
  { name: 'YUEDU_RETENTION', kind: 'bool' },
  { name: 'YUEDU_STALL_WATCH', kind: 'bool' },
  { name: 'YUEDU_STEALTH', kind: 'bool' },
  { name: 'YUEDU_BATCH_CONCURRENCY', kind: 'int' },
  { name: 'YUEDU_BATCH_WORKER_MEM_MB', kind: 'int' },
  { name: 'YUEDU_CACHE_RETENTION_DAYS', kind: 'int', allowZero: true },
  { name: 'YUEDU_JS_CONTENT_TIMEOUT_MS', kind: 'int' },
  { name: 'YUEDU_LOG_RETENTION_DAYS', kind: 'int', allowZero: true },
  { name: 'YUEDU_NET_MAX_BODY_MB', kind: 'int' },
  { name: 'YUEDU_TOC_CONC', kind: 'int' },
  { name: 'YUEDU_TOC_CONC_MAX', kind: 'int' },
  { name: 'YUEDU_TTS_JS_TIMEOUT_MS', kind: 'int' },
  { name: 'YUEDU_VERIFY_CODE_TIMEOUT_MS', kind: 'int' },
  { name: 'YUEDU_WORKER_SAB_MAX_MB', kind: 'int' },
  { name: 'YUEDU_COOKIES_FILE', kind: 'path' },
  { name: 'YUEDU_DATA_DIR', kind: 'path', requireAbsolute: true },
  { name: 'YUEDU_IMPORTED_FILE', kind: 'path' },
  { name: 'YUEDU_KV_FILE', kind: 'path' },
  { name: 'YUEDU_LOGIN_INFO_FILE', kind: 'path' },
  { name: 'YUEDU_NETWORK_PROXY_FILE', kind: 'path' },
  { name: 'YUEDU_SERVER_DIR', kind: 'path' },
  { name: 'YUEDU_SESSION_UA_FILE', kind: 'path' },
  { name: 'YUEDU_SHARE_DL_FILE', kind: 'path' },
  { name: 'YUEDU_SOURCE_DB', kind: 'path' },
  { name: 'YUEDU_VAULT_KEY_FILE', kind: 'path' },
  { name: 'YUEDU_WEBDAV_FILE', kind: 'path' },
  { name: 'YUEDU_WEB_DIST', kind: 'path' },
];

export interface EnvIssue {
  name: string;
  value: string;
  reason: string;
  /** `reset` = 已删除该变量（回落默认）；`warn` = 只提示（值保留） */
  action: 'reset' | 'warn';
}

export interface EnvCheckResult {
  issues: EnvIssue[];
  /** 严格模式（`YUEDU_ENV_STRICT=1`）下已抛错 ⇒ 调用方不会再拿到值 */
  strict: boolean;
}

/** 单条判定；`null` = 合规 */
export function judgeEnv(spec: EnvSpec, raw: string): { reason: string; reset: boolean } | null {
  if (spec.kind === 'port') {
    if (!/^\d+$/.test(raw)) return { reason: '端口必须是十进制整数', reset: true };
    const n = Number(raw);
    if (!(n >= 1 && n <= 65535)) return { reason: '端口必须在 1–65535', reset: true };
    return null;
  }
  if (spec.kind === 'bool') {
    return raw === '0' || raw === '1' ? null : { reason: '开关只接受 0 / 1', reset: true };
  }
  if (spec.kind === 'int') {
    if (!/^\d+$/.test(raw)) return { reason: '必须是十进制整数', reset: true };
    if (!spec.allowZero && Number(raw) === 0) return { reason: '必须是正整数（0 不合法）', reset: true };
    return null;
  }
  // path
  if (!raw.trim()) return { reason: '路径不能为空', reset: true };
  if (spec.requireAbsolute && !/^([A-Za-z]:[\\/]|\\\\|\/)/.test(raw)) {
    return { reason: '相对路径会随 cwd 变（桌面与 bat 不同），建议写绝对路径', reset: false };
  }
  return null;
}

/**
 * 校验并就地清理 `env`（删掉非法值）。**不抛错** —— 抛错留给 `checkStartupEnv`。
 *
 * @param env 通常是 `process.env`；测试传普通对象
 * @param specs 默认 `ENV_SPECS`
 */
export function checkEnv(
  env: Record<string, string | undefined>,
  specs: readonly EnvSpec[] = ENV_SPECS,
): EnvCheckResult {
  const issues: EnvIssue[] = [];
  for (const spec of specs) {
    const raw = env[spec.name];
    if (typeof raw !== 'string') continue; // 没设 = 用默认，不算问题
    const bad = judgeEnv(spec, raw);
    if (!bad) continue;
    issues.push({ name: spec.name, value: raw, reason: bad.reason, action: bad.reset ? 'reset' : 'warn' });
    if (bad.reset) delete env[spec.name];
  }
  return { issues, strict: env.YUEDU_ENV_STRICT === '1' };
}

/**
 * 进程入口调用一次：打印问题（`reset` 额外提示「已回落默认」），严格模式下抛错。
 *
 * 放在 `./env-boot` 里、被 `index.ts` **第一个** import —— 必须早于 `./app`（装配期就读 env）。
 */
export function checkStartupEnv(env: Record<string, string | undefined> = process.env): EnvCheckResult {
  const r = checkEnv(env);
  for (const i of r.issues) {
    const tail = i.action === 'reset' ? ' ⇒ 已忽略，回落默认' : ' ⇒ 请改为绝对路径或清空该变量';
    console.warn(`[env] ${i.name}=${JSON.stringify(i.value)} ${i.reason}${tail}`);
  }
  if (r.strict && r.issues.length) {
    const listed = r.issues.map((i) => `${i.name}=${JSON.stringify(i.value)}（${i.reason}）`).join('；');
    throw new Error(`[env] 环境变量校验失败（YUEDU_ENV_STRICT=1）：${listed}`);
  }
  return r;
}
