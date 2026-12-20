/**
 * Java 可执行文件定位（yuedu R34：从 `index.ts` 抽出，解开包内静态环）
 *
 * 为什么单独一层：`dex.ts` / `guard-dex.ts` / `stubs.ts` / `jdk.ts` 都要找 `java`/`javac`/`jar`，
 * 而 `index.ts` 又要把这些工具 re-export 出去 ⇒ 4 个文件反向 import `index` 形成 5 文件环
 * （`node scripts/cycle-check.mjs packages/sidecar-jvm` 实测 SCC 1 / 9 条边）。
 * 把纯函数放在叶子模块里，依赖方向就只剩 `index → 各工具 → java-bin`。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 从 JAVA_HOME 或 PATH 找可执行文件 */
export function findJavaBin(name: 'java' | 'javac' | 'jar', explicit?: string): string {
  if (explicit) return explicit;
  const home = process.env['JAVA_HOME'];
  if (home) {
    const exe = process.platform === 'win32' ? `${name}.exe` : name;
    const p = join(home, 'bin', exe);
    if (existsSync(p)) return p;
  }
  return name; // 交给 PATH 解析
}
