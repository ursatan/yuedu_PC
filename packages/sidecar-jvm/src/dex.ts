/**
 * `#891` D-S2：DEX → JAR 转换与产物缓存
 *
 * ## 为什么需要
 * 语料 25 个 jar **全是 DEX**（里面只有 `classes.dex`），JVM 的 URLClassLoader 认不了。
 * 必须先用 dex2jar 转成普通 `.class` jar —— 这一步是 25/25 的必经之路。
 *
 * ## 资产策略（用户拍板：按需下载，不随包）
 * `dex-tools-v2.4.zip`（约 19MB）首次使用时下载到 `assetsDir`，解包后缓存；
 * 不进仓库、不进安装包的默认体积。转换产物按 **源 jar 内容哈希 + 工具版本** 分目录，
 * 同一 jar 只转一次。
 *
 * ## 版本号的纪律（Win-box 的教训）
 * 工具版本升级或 Android 桩内容变化时，**必须把 VERSION 加 1**，否则旧产物会命中缓存，
 * 表现为「明明改了桩，跑出来还是老结果」—— 极难查。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { readZip } from '@yuedu/core';
import { findJavaBin } from './java-bin';

/** 产物缓存版本：**改工具版本 / 改桩内容必须 +1** */
export const DEX_CACHE_VERSION = 1;
export const DEX_TOOL_VERSION = '2.4';
export const DEFAULT_DEX_TOOL_URL =
  'https://github.com/pxb1988/dex2jar/releases/download/v2.4/dex-tools-v2.4.zip';

export interface DexToolOptions {
  /** 资产根目录（建议 `<DATA_DIR>/tvbox-assets/dex2jar`） */
  assetsDir: string;
  /** 工具 zip 下载地址（可替换为离线镜像） */
  downloadUrl?: string;
  /** 注入 fetch / 写文件，便于测试用夹具，不真下 19MB */
  fetchBytes?: (url: string) => Promise<Buffer>;
  java?: string;
  /** 产物输出日志 */
  onLog?: (msg: string) => void;
}

export interface DexTool {
  readonly toolDir: string;
  /** 确保工具已就绪，返回目录 */
  ensure(): Promise<string>;
  /** jar → classes.jar（内容哈希缓存），返回转换后 jar 路径 */
  convert(jarPath: string): Promise<string>;
  /** 只查缓存，不下载不转换 */
  cached(jarPath: string): string | undefined;
}

function sha(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 20);
}

export function createDexTool(opts: DexToolOptions): DexTool {
  const toolDir = join(resolve(opts.assetsDir), `dex-tools-${DEX_TOOL_VERSION}`);
  const cacheRoot = join(resolve(opts.assetsDir), 'converted', `v${DEX_CACHE_VERSION}`);
  const java = findJavaBin('java', opts.java);
  const log = (m: string): void => opts.onLog?.(m);
  let ensuring: Promise<string> | undefined;

  const ensure = (): Promise<string> => {
    if (ensuring) return ensuring;
    ensuring = (async () => {
      const marker = join(toolDir, '.ready');
      if (existsSync(marker)) return toolDir;

      const url = opts.downloadUrl ?? DEFAULT_DEX_TOOL_URL;
      const fetchBytes = opts.fetchBytes ?? (async (u: string): Promise<Buffer> => {
        try {
          const r = await fetch(u, { signal: AbortSignal.timeout(120_000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return Buffer.from(await r.arrayBuffer());
        } catch (e) {
          // 实测：Node fetch 下 19MB GitHub Release 会 ECONNRESET，curl 同一 URL 正常。
          // 与 core 的 curlSyncFetch 同一思路 —— 大文件走 curl，失败再报原始错误。
          log(`fetch 失败（${e instanceof Error ? e.message : String(e)}），改用 curl`);
          try {
            // `-sS`：静默进度条但保留错误信息——进度条会污染服务日志（每次几十行百分号）
            return execFileSync('curl', ['-sS', '-fL', '--retry', '2', '--connect-timeout', '15', '--max-time', '300', u], {
              maxBuffer: 200 * 1024 * 1024,
              timeout: 310_000,
            });
          } catch {
            throw new Error(`dex2jar 下载失败：${e instanceof Error ? e.message : String(e)}`);
          }
        }
      });
      log(`下载 dex2jar：${url}`);
      const zip = await fetchBytes(url);
      const z = readZip(zip);
      if (!z.ok) throw new Error(`dex2jar zip 解包失败：${z.reason}`);

      // 发布包里有统一的顶层目录 `dex-tools-v2.4/`，剥掉它，
      // 否则工具会落在 <toolDir>/dex-tools-v2.4/lib 而 classpath 找不到。
      const tops = new Set(z.entries.map((e) => e.name.split('/')[0] ?? ''));
      const strip = tops.size === 1 ? [...tops][0] : '';
      mkdirSync(toolDir, { recursive: true });
      for (const e of z.entries) {
        const rel = strip && e.name.startsWith(`${strip}/`) ? e.name.slice(strip.length + 1) : e.name;
        if (!rel) continue;
        const target = join(toolDir, rel);
        if (!target.startsWith(toolDir)) throw new Error(`zip 条目越界：${e.name}`);
        mkdirSync(join(target, '..'), { recursive: true });
        writeFileSync(target, e.data);
      }
      writeFileSync(marker, `${DEX_TOOL_VERSION}:${sha(zip)}`);
      log(`dex2jar 就绪：${toolDir}`);
      return toolDir;
    })().catch((e) => {
      ensuring = undefined; // 失败允许重试，不要永久缓存 rejected promise
      throw e;
    });
    return ensuring;
  };

  const cached = (jarPath: string): string | undefined => {
    const p = resolve(jarPath);
    if (!existsSync(p)) return undefined;
    const out = join(cacheRoot, sha(readFileSync(p)), 'classes.jar');
    return existsSync(out) ? out : undefined;
  };

  return {
    toolDir,
    ensure,
    cached,

    async convert(jarPath: string) {
      const hit = cached(jarPath);
      if (hit) return hit;
      const dir = await ensure();

      const src = resolve(jarPath);
      if (!existsSync(src)) throw new Error(`源 jar 不存在：${src}`);
      const outDir = join(cacheRoot, sha(readFileSync(src)));
      mkdirSync(outDir, { recursive: true });
      const out = join(outDir, 'classes.jar');

      // 直接调 Main-Class，不用 .sh/.bat —— 跨平台且不用给脚本加执行位
      const cp = join(dir, 'lib', '*');
      log(`转换 ${src} → ${out}`);
      execFileSync(java, [
        '-cp', cp,
        'com.googlecode.dex2jar.tools.Dex2jarCmd',
        '-f', '-o', out, src,
      ], { stdio: 'pipe', timeout: 120_000 });

      if (!existsSync(out) || statSync(out).size === 0) throw new Error('dex2jar 没有产出文件');
      return out;
    },
  };
}
