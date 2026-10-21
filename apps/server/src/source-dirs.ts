/**
 * `#560` **书源目录解析：默认值绝不能悄悄指向测试夹具。**
 *
 * 实际事故（2026-10-21/22，用户报「源 ID 突然变成数字编号、导入的 v3.9.61 不见了」）：
 *
 *   `BOOK_DIR` 原来的默认值是 `tests/fixtures/sources/book`（**测试夹具**，502 个文件里 499 个
 *   文件名是数字 ⇒ id 就是数字）。而用户真正的源库是 `data/sources/book-482`（486 个，
 *   文件名是 URL 派生的 id，如 `https___api-bc.wtzw.com_____API.json`）。
 *   `start-server.bat` 里有一行 `set YUEDU_BOOK_DIR=…\data\sources\book-482` 遮盖了这个默认值，
 *   所以**走 .bat 起服务时一切正常**；一旦有人（我）直接 `node apps/desktop/server-bundle.mjs`，
 *   就静默加载了夹具 ⇒ 源全变数字 id、用户导入的源「消失」，且**没有任何提示**。
 *
 * 判据（按优先级）：
 *   ① `YUEDU_BOOK_DIR` 显式给了 ⇒ 用它（来源 `env`）
 *   ② 否则扫 `data/sources/book-*`，取**批号最大**且有 .json 的那批（来源 `data`）
 *   ③ 再退 `data/sources/book`
 *   ④ 都没有才用夹具，**并带 warning**（来源 `fixtures`）
 *
 * ★ 为什么不把默认值改成硬编码 `book-482`：批次号会变（下次导出是 483/484），硬编码就是
 *   「两处判据」的老毛病。批号只在**选目录**时用一次，之后一律以目录里的文件为准。
 */

import fs from 'node:fs';
import path from 'node:path';

export type BookDirOrigin = 'env' | 'data' | 'fixtures';

export interface BookDirInfo {
  dir: string;
  origin: BookDirOrigin;
  /** 目录里的 .json 数（不含 `_index.json`） */
  count: number;
  /** `data/sources` 下发现的所有批次（诊断用） */
  batches?: string[];
  /** 必须显示给人看的告警（例如正在用测试夹具） */
  warning?: string;
}

export interface ResolveBookDirOpts {
  repoRoot: string;
  envBookDir?: string;
  /** 测试注入点 */
  listDir?: (p: string) => string[];
  existsDir?: (p: string) => boolean;
}

function countSources(files: string[]): number {
  return files.filter((f) => f.toLowerCase().endsWith('.json') && f !== '_index.json').length;
}

/** `book-482` → 482；不是 `book-<数字>` 返回 -1 */
function batchNo(name: string): number {
  const m = /^book-(\d+)$/.exec(name);
  return m ? Number(m[1]) : -1;
}

export function resolveBookDir(opts: ResolveBookDirOpts): BookDirInfo {
  const listDir = opts.listDir ?? ((p: string) => {
    try {
      return fs.readdirSync(p);
    } catch {
      return [];
    }
  });
  const existsDir = opts.existsDir ?? ((p: string) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });

  const envDir = (opts.envBookDir ?? '').trim();
  if (envDir) {
    const files = listDir(envDir);
    const count = countSources(files);
    return {
      dir: envDir,
      origin: 'env',
      count,
      // 显式指定但一个源都没有 ⇒ 也是「加载错了」，要响
      ...(count === 0 ? { warning: `YUEDU_BOOK_DIR 指向的目录里没有 .json 源：${envDir}` } : {}),
    };
  }

  const sourcesRoot = path.join(opts.repoRoot, 'data', 'sources');
  const batches = (existsDir(sourcesRoot) ? listDir(sourcesRoot) : [])
    .filter((n) => batchNo(n) >= 0 && existsDir(path.join(sourcesRoot, n)))
    .sort((a, b) => batchNo(b) - batchNo(a));
  for (const b of batches) {
    const dir = path.join(sourcesRoot, b);
    const count = countSources(listDir(dir));
    if (count > 0) return { dir, origin: 'data', count, batches };
  }
  const plain = path.join(sourcesRoot, 'book');
  if (existsDir(plain)) {
    const count = countSources(listDir(plain));
    if (count > 0) return { dir: plain, origin: 'data', count, batches };
  }

  // 落到夹具：**必须**告警（用户会看到数字 id、以为源丢了）
  const fixtures = path.join(opts.repoRoot, 'tests', 'fixtures', 'sources', 'book');
  const count = countSources(listDir(fixtures));
  return {
    dir: fixtures,
    origin: 'fixtures',
    count,
    ...(batches.length ? { batches } : {}),
    warning:
      `正在使用**测试夹具**作为书源目录（${fixtures}，${count} 个，文件名多为数字 ⇒ 界面上的 id 是数字编号）。` +
      '这不是你的源库 —— 用 start-server.bat 起服务，或设置 YUEDU_BOOK_DIR 指向 data/sources/book-*。',
  };
}
