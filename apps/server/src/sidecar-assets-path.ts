/**
 * sidecar 资产的定位（`#891` 打包约束）
 *
 * ## 为什么需要单独一层
 * jar 路线依赖 `packages/sidecar-jvm/assets`（`SpiderRunner.java` + Android/catvod 桩）。
 * 开发期它在仓库里，发布期它必须在安装包内、且**被 asarUnpack**（`javac` 读不了 asar 虚拟文件系统）。
 * 两边路径不同，写死任何一边都会造成「开发机一切正常、发布版一律报找不到 SpiderRunner.java」。
 *
 * ## 顺序
 * 1. `YUEDU_SIDECAR_ASSETS`（显式覆盖，运维/测试用）
 * 2. 发布形态：`process.resourcesPath/app.asar.unpacked/sidecar-assets`（electron-builder 的放法）
 * 3. 发布形态备选：`<exe 同级>/resources/app.asar.unpacked/sidecar-assets`
 * 4. 开发形态：`<repo>/packages/sidecar-jvm/assets`
 *
 * 判定条件不是「目录存在」，而是**目录里有 `SpiderRunner.java`** ——
 * 空目录或只拷了一半的目录同样会让 javac 失败，必须当成没找到。
 */
import { existsSync } from 'node:fs';
import { posix, win32, type PlatformPath } from 'node:path';

export interface ResolveOptions {
  env?: Record<string, string | undefined>;
  exists?: (p: string) => boolean;
  resourcesPath?: string;
  execPath?: string;
  repoRoot: string;
}

/**
 * 候选串的**形态判定**：只看字符串本身，不看跑在哪台机器上。
 *
 * `C:/x`、`C:\x`、`\\server\share` 是 Windows 形态 ⇒ 用 `path.win32` 拼；其余按 POSIX。
 *
 * 为什么不能直接 `resolve()` 兜底：POSIX 上 `resolve('F:/repo')` 会把 `F:` 当成普通目录名，
 * 拼成 `<cwd>/F:/repo` ⇒ 发布形态（`resources/app.asar.unpacked/…`）的候选全部落空，
 * 出现「Windows 上一切正常、Linux 上一定报找不到 SpiderRunner.java」。
 */
function pathApiOf(p: string): PlatformPath {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\') ? win32 : posix;
}

/** 按**候选自身**的形态取绝对路径（不跟随宿主平台） */
function absOf(p: string): string {
  return pathApiOf(p).resolve(p);
}

/** 按 `base` 自身的形态显式拼接，宿主的路径分隔符不得混入 */
function joinFor(base: string, ...parts: string[]): string {
  return pathApiOf(base).join(base, ...parts);
}

/** 一个可用的 sidecar 资产目录必须同时有这两个东西 */
export function isUsableSidecarDir(dir: string, exists: (p: string) => boolean = existsSync): boolean {
  return exists(joinFor(dir, 'SpiderRunner.java')) && exists(joinFor(dir, 'stubs'));
}

/** `#891` E：CPython 侧车资产目录（runner.py + base/spider.py） */
export function isUsablePySidecarDir(dir: string, exists: (p: string) => boolean = existsSync): boolean {
  return exists(joinFor(dir, 'runner.py')) && exists(joinFor(dir, 'base', 'spider.py'));
}

/**
 * `#891` E：定位 `packages/sidecar-py/assets`。
 *
 * 与 JVM 资产**分开查找**：两套资产的发布位置相同但内容无关，
 * 合成一个目录会让「装了 jar 资产但漏拷 py 资产」被误判为可用。
 */
export function resolvePySidecarAssets(opts: ResolveOptions): { dir: string; missing: boolean; tried: string[] } {
  const env = opts.env ?? process.env;
  const exists = opts.exists ?? existsSync;
  const tried: string[] = [];

  const push = (p: string | undefined): string | undefined => {
    if (!p) return undefined;
    const abs = absOf(p);
    if (tried.includes(abs)) return undefined;
    tried.push(abs);
    return abs;
  };

  const candidates: Array<string | undefined> = [];
  candidates.push(push(env['YUEDU_SIDECAR_PY_ASSETS']));

  const resources = opts.resourcesPath ?? (process as { resourcesPath?: string }).resourcesPath;
  if (resources) {
    candidates.push(push(joinFor(resources, 'app.asar.unpacked', 'sidecar-py-assets')));
    candidates.push(push(joinFor(resources, 'sidecar-py-assets')));
  }
  const execPath = opts.execPath ?? process.execPath;
  if (execPath) {
    const api = pathApiOf(execPath);
    candidates.push(push(api.join(api.dirname(execPath), 'resources', 'app.asar.unpacked', 'sidecar-py-assets')));
  }
  candidates.push(push(joinFor(opts.repoRoot, 'packages', 'sidecar-py', 'assets')));

  for (const c of candidates) {
    if (c && isUsablePySidecarDir(c, exists)) return { dir: c, missing: false, tried };
  }
  return { dir: candidates[0] ?? joinFor(opts.repoRoot, 'packages', 'sidecar-py', 'assets'), missing: true, tried };
}

/**
 * 返回第一个可用目录；都不可用则返回 `{ dir: 首选路径, missing: true }`，
 * 让调用方能把「我找过哪里」告诉用户，而不是一句 undefined。
 */
export function resolveSidecarAssets(opts: ResolveOptions): { dir: string; missing: boolean; tried: string[] } {
  const env = opts.env ?? process.env;
  const exists = opts.exists ?? existsSync;
  const tried: string[] = [];

  const push = (p: string | undefined): string | undefined => {
    if (!p) return undefined;
    const abs = absOf(p);
    if (tried.includes(abs)) return undefined;
    tried.push(abs);
    return abs;
  };

  const candidates: Array<string | undefined> = [];
  candidates.push(push(env['YUEDU_SIDECAR_ASSETS']));

  const resources = opts.resourcesPath ?? (process as { resourcesPath?: string }).resourcesPath;
  if (resources) {
    candidates.push(push(joinFor(resources, 'app.asar.unpacked', 'sidecar-assets')));
    candidates.push(push(joinFor(resources, 'sidecar-assets')));
  }
  const execPath = opts.execPath ?? process.execPath;
  if (execPath) {
    const api = pathApiOf(execPath);
    candidates.push(push(api.join(api.dirname(execPath), 'resources', 'app.asar.unpacked', 'sidecar-assets')));
  }
  candidates.push(push(joinFor(opts.repoRoot, 'packages', 'sidecar-jvm', 'assets')));

  for (const c of candidates) {
    if (c && isUsableSidecarDir(c, exists)) return { dir: c, missing: false, tried };
  }
  return { dir: candidates[0] ?? joinFor(opts.repoRoot, 'packages', 'sidecar-jvm', 'assets'), missing: true, tried };
}
