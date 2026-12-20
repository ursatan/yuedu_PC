/**
 * `#891` S6：把 `assets/stubs/**` 编成 stubs.jar（带内容哈希缓存）
 *
 * ## 为什么单独一步
 * `SpiderRunner` 只编自己；Android / catvod 的桩是**另一批 java 源文件**，
 * 必须编成 jar 挂到 classpath 上，转换后的 spider 才能链接。
 *
 * ## 缓存键 = 所有桩源码的内容哈希
 * 改任何一个桩文件都会生成新 jar。这比 mtime 可靠（git checkout 会把 mtime 改回旧值），
 * 也避免"改了桩却还是老行为"这类最难查的问题。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { findJavaBin } from './java-bin';

export interface StubJarOptions {
  /** sidecar 包的 assets 目录（其下有 `stubs/`） */
  assetsDir: string;
  /** 缓存目录（缺省 `<assetsDir>/.build`） */
  cacheDir?: string;
  javac?: string;
  jar?: string;
  /** 编译/打包时需要能看到的依赖（okhttp 等），用于 `-cp` */
  classpath?: string[];
}

function listJava(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.java')) out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/** 返回可用的 stubs.jar 路径；桩源码缺失时抛错（否则后面全是难懂的 NoClassDefFound） */
export async function ensureStubJar(opts: StubJarOptions): Promise<string> {
  const assets = resolve(opts.assetsDir);
  const stubsDir = join(assets, 'stubs');
  const files = listJava(stubsDir);
  if (!files.length) throw new Error(`找不到桩源码：${stubsDir}`);

  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(f.slice(stubsDir.length));
    hash.update(readFileSync(f));
  }
  const key = hash.digest('hex').slice(0, 16);

  const cacheDir = resolve(opts.cacheDir ?? join(assets, '.build'));
  const outJar = join(cacheDir, `stubs-${key}.jar`);
  if (existsSync(outJar) && statSync(outJar).size > 0) return outJar;

  mkdirSync(cacheDir, { recursive: true });
  const classesDir = join(cacheDir, `classes-${key}`);
  mkdirSync(classesDir, { recursive: true });

  const javac = findJavaBin('javac', opts.javac);
  const jarBin = findJavaBin('jar', opts.jar);
  const cp = (opts.classpath ?? []).join(process.platform === 'win32' ? ';' : ':');

  const javacArgs = ['-encoding', 'UTF-8', '-nowarn', ...(cp ? ['-cp', cp] : []), '-d', classesDir, ...files];
  execFileSync(javac, javacArgs, { stdio: 'pipe', timeout: 120_000 });
  if (!existsSync(classesDir)) throw new Error('javac 没有产出 classes 目录');

  const tmpJar = `${outJar}.part-${process.pid}-${Date.now()}`;
  execFileSync(jarBin, ['cf', tmpJar, '-C', classesDir, '.'], { stdio: 'pipe', timeout: 60_000 });
  renameSync(tmpJar, outJar);
  return outJar;
}

/** stubs 目录（诊断用） */
export function stubsDirOf(assetsDir: string): string {
  return dirname(join(resolve(assetsDir), 'stubs', 'x'));
}
