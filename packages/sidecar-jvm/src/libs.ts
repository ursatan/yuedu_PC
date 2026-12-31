/**
 * `#891` S6：jar spider 需要的第三方库（按需下载，不入仓）
 *
 * ## 为什么要这几个
 * 转换后的 spider 类在链接期就会引用它们，缺一个就 `NoClassDefFoundError`：
 * | 库 | 谁在用 | 缺失时的典型报错 |
 * |---|---|---|
 * | `org.json` | 绝大多数 spider 拼 JSON | `NoClassDefFoundError: org/json/JSONObject` |
 * | `gson` | 解析站点接口 | `NoClassDefFoundError: com/google/gson/JsonObject` |
 * | `okhttp3` + `okio` + `kotlin-stdlib` | 发请求 | `NoClassDefFoundError: okhttp3/OkHttpClient$Builder` |
 * | `nanohttpd` | 本地代理类 spider | `NoClassDefFoundError: fi/iki/elonen/NanoHTTPD` |
 *
 * 实测缺失这些时 homeContent 覆盖是 0/23；补齐后到 10/23（见 `rounds/2026-11-28-09`）。
 *
 * ## 策略
 * 与 dex2jar 一致：**首次用到才下载**，缓存在 `dir` 下；已存在且非空即视为可用
 * （这些都是稳定版本，不做 md5 校验；要换版本时改 `version` 让文件名变化即可）。
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface LibSpec {
  name: string;
  url: string;
  /** 期望的最小字节数（防半截文件被当成可用） */
  minBytes: number;
}

export const DEFAULT_LIBS: LibSpec[] = [
  { name: 'json-20240303.jar', url: 'https://repo1.maven.org/maven2/org/json/json/20240303/json-20240303.jar', minBytes: 50_000 },
  { name: 'gson-2.11.0.jar', url: 'https://repo1.maven.org/maven2/com/google/code/gson/gson/2.11.0/gson-2.11.0.jar', minBytes: 200_000 },
  /**
   * ★ `#941` OkHttp 4：`SoAiPanSoo` 调 `RequestBody.create(String, MediaType)`，
   * 这是 OkHttp 4 的静态签名；3.14.9 只有 `create(MediaType, String)`，会
   * `NoSuchMethodError`。OkHttp 4 与 3.14 保持二进制兼容，且同时提供两套重载，
   * 所以直接升级（含 Kotlin 依赖的 okio 3 + kotlin-stdlib）而不是打补丁 jar
   * —— 同一 FQN 的类无法用另一个 jar 补静态方法。
   * 回归见 `docs/rounds/` 本轮（33 条影视仓 jar 源 OkHttp3/4 对照）。
   */
  { name: 'okhttp-4.12.0.jar', url: 'https://repo1.maven.org/maven2/com/squareup/okhttp3/okhttp/4.12.0/okhttp-4.12.0.jar', minBytes: 700_000 },
  { name: 'okio-jvm-3.6.0.jar', url: 'https://repo1.maven.org/maven2/com/squareup/okio/okio-jvm/3.6.0/okio-jvm-3.6.0.jar', minBytes: 300_000 },
  { name: 'kotlin-stdlib-1.8.21.jar', url: 'https://repo1.maven.org/maven2/org/jetbrains/kotlin/kotlin-stdlib/1.8.21/kotlin-stdlib-1.8.21.jar', minBytes: 1_500_000 },
  { name: 'nanohttpd-2.3.1.jar', url: 'https://repo1.maven.org/maven2/org/nanohttpd/nanohttpd/2.3.1/nanohttpd-2.3.1.jar', minBytes: 30_000 },
  /**
   * ★ 瓜子（`csp_Gz360`）实测：`init token error: Cannot find any provider supporting
   * RSA/None/PKCS1Padding`。这个变换名是 **Android 的 BouncyCastle 专有**（标准 SunJCE
   * 只有 PKCS1Padding 但没有 NONE 模式）⇒ token 拿不到 ⇒ home 出分类、**category 全空**。
   * 补 BC 并在侧车里注册（排在末位，不影响默认算法选择）即可。
   * 8MB 的 jar 只在首次用到 jar 源时下载一次，之后走缓存。
   */
  {
    name: 'bcprov-jdk18on-1.78.1.jar',
    url: 'https://repo1.maven.org/maven2/org/bouncycastle/bcprov-jdk18on/1.78.1/bcprov-jdk18on-1.78.1.jar',
    minBytes: 5_000_000,
  },
];

export interface LibsOptions {
  dir: string;
  fetchBytes?: (url: string) => Promise<Buffer>;
  onLog?: (msg: string) => void;
}

/** 确保依赖库在本地可用，返回 jar 路径数组（顺序稳定，便于缓存 classpath） */
export async function ensureLibs(opts: LibsOptions): Promise<string[]> {
  const dir = resolve(opts.dir);
  mkdirSync(dir, { recursive: true });
  const fetchBytes = opts.fetchBytes ?? (async (url: string): Promise<Buffer> => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      const { execFileSync } = await import('node:child_process');
      return execFileSync('curl', ['-sS', '-fL', '--retry', '2', '--connect-timeout', '15', '--max-time', '120', url], {
        maxBuffer: 64 * 1024 * 1024,
        timeout: 130_000,
      }) as Buffer;
    }
  });

  const out: string[] = [];
  for (const lib of DEFAULT_LIBS) {
    const p = join(dir, lib.name);
    if (existsSync(p) && statSync(p).size >= lib.minBytes) {
      out.push(p);
      continue;
    }
    opts.onLog?.(`下载依赖 ${lib.name}`);
    const buf = await fetchBytes(lib.url);
    if (buf.length < lib.minBytes) throw new Error(`依赖 ${lib.name} 下载不完整（${buf.length} 字节）`);
    // 先写临时文件再 rename：半截文件不能留下
    const tmp = `${p}.part-${process.pid}-${Date.now()}`;
    writeFileSync(tmp, buf);
    const { renameSync } = await import('node:fs');
    renameSync(tmp, p);
    out.push(p);
  }
  return out;
}
