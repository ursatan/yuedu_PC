#!/usr/bin/env node
/**
 * 发布形态冒烟：直接从**出包目录**里的 sidecar 资产起一次 JVM（`#891`）
 *
 * ## 它防的是什么
 * 「开发机全绿、发布版全红」：`packages/sidecar-jvm/assets` 没进包、
 * 或进了包但没 `asarUnpack`（javac 读不了 asar）——这两种情况下
 * 发布版的 jar 源全部报「缺少适配层」，而所有测试都在仓库里跑，看不出来。
 *
 * ## 用法
 * ```
 * npx tsx scripts/smoke-packaged-jar.ts            # 自动找最新 release
 * npx tsx scripts/smoke-packaged-jar.ts <release>  # 指定 release 目录
 * ```
 * 需要本机有 JDK；需要 `data/TVBox` 下至少一个 DEX jar（离线，不联网）。
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { resolveSidecarAssets } from '../apps/server/src/sidecar-assets-path';
import { createTvboxJarRuntime, isDexJar } from '../apps/server/src/tvbox-jar-runtime';

const REPO = process.cwd();

function newestRelease(): string | undefined {
  const dirs = readdirSync(join(REPO, 'apps', 'desktop'))
    .filter((n) => n.startsWith('release-'))
    .map((n) => join(REPO, 'apps', 'desktop', n))
    .filter((d) => existsSync(join(d, 'win-unpacked', 'resources')))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return dirs[0];
}

function firstDexJar(): string | undefined {
  const root = join(REPO, 'data', 'TVBox');
  if (!existsSync(root)) return undefined;
  const walk = (d: string): string[] => {
    const out: string[] = [];
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) out.push(...walk(p));
      else if (e.name.toLowerCase().endsWith('.jar')) out.push(p);
    }
    return out;
  };
  return walk(root).find((p) => {
    try {
      return isDexJar(p);
    } catch {
      return false;
    }
  });
}

async function main(): Promise<void> {
  const release = process.argv[2] ?? newestRelease();
  if (!release) {
    console.error('找不到 release 目录（先跑一次出包）');
    process.exit(2);
  }
  const resources = join(release, 'win-unpacked', 'resources');
  const assets = resolveSidecarAssets({
    repoRoot: join(REPO, '__nonexistent__'), // 故意不指向仓库，逼它走发布形态
    resourcesPath: resources,
    execPath: join(release, 'win-unpacked', 'YueDu.exe'),
    env: {},
  });
  console.log(`release : ${release}`);
  console.log(`assets  : ${assets.dir}`);
  console.log(`missing : ${assets.missing}`);
  if (assets.missing) {
    console.error('❌ 发布形态找不到 sidecar 资产：jar 源会在发布版里全红');
    process.exit(1);
  }

  const jar = firstDexJar();
  if (!jar) {
    console.error('跳过运行时检查：data/TVBox 下没有 DEX jar（离线冒烟需要本地语料）');
    process.exit(0);
  }

  const rt = createTvboxJarRuntime({
    cacheRoot: join(REPO, 'tmp', 'smoke-packaged-cache'),
    sidecarAssets: assets.dir,
    onLog: (m) => console.log(`[rt] ${m}`),
  });
  try {
    const t0 = Date.now();
    const p = await rt.prepare({ jar, api: 'csp_AppYs', ext: '' });
    const raw = await rt.call(p.className, 'homeContent', [true]);
    console.log(`✅ ${p.className} homeContent ${raw.length} 字节，用时 ${Date.now() - t0}ms`);
    if (raw.length < 10) {
      console.error('❌ 返回内容过短，疑似没真正跑起来');
      process.exit(1);
    }
  } finally {
    rt.dispose();
  }
}

void main();
