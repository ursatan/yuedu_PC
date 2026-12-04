/**
 * `#891` C4：catvod JS 的相对依赖加载器（server 侧实现）
 *
 * catvod 蜘蛛写 `import { load, _ } from './lib/cat.js'`。本仓有两条本地来源：
 *   · **本地资产**（`localjs://<hash>/<file>`）：扁平存储、没有目录，依赖只能按**文件名**找
 *     （用户必须把 `cat.js` 一起导入）；
 *   · **本地包**：解包目录有完整层级，按「导入方目录 + spec」归一后交给 `resolveClan`。
 *
 * 网络依赖不在这里处理：引擎缺省会用 `ctx.http` 按相对 URL 取。
 */
import fs from 'node:fs';
import path from 'node:path';

import type { CatvodModuleLoader } from '@yuedu/engine-tvbox';

import type { TvboxAssetsStore } from './tvbox-assets';
import type { TvboxPackageStore } from './tvbox-package';

export interface CatvodModuleLoaderStores {
  assets: Pick<TvboxAssetsStore, 'list' | 'apiOf' | 'pathOf'>;
  packages: Pick<TvboxPackageStore, 'list' | 'resolveClan'>;
}

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '');

function clanRel(url: string): string | undefined {
  const m = /^clan:\/\/[^/]*\/(.*)$/i.exec(url);
  return m?.[1];
}

export function createCatvodModuleLoader(stores: CatvodModuleLoaderStores): CatvodModuleLoader {
  return ({ spec, from }) => {
    const baseName = path.basename(String(spec).split('?')[0] ?? '');
    const readFile = (p: string | undefined): string | undefined =>
      p && fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined;

    // 本地资产：只按文件名找（asset 是扁平存储）
    if (/^localjs:\/\//i.test(from) || /^asset:/i.test(from) || spec.startsWith('./') || spec.startsWith('../')) {
      const hit = stores.assets.list().find((a) => a.name === baseName);
      if (hit) {
        const text = readFile(stores.assets.pathOf(stores.assets.apiOf(hit)));
        if (text !== undefined) return { text };
      }
    }

    // 本地包：from 归一成包内相对路径，按「导入方目录 + spec」解析
    for (const pkg of stores.packages.list()) {
      let fromRel = clanRel(from);
      if (!fromRel && from.startsWith(pkg.dir)) fromRel = path.relative(pkg.dir, from);
      if (!fromRel) fromRel = from;
      const joined = norm(path.posix.join(path.posix.dirname(norm(fromRel)), String(spec)));
      for (const cand of [joined, norm(String(spec)), baseName]) {
        const text = readFile(stores.packages.resolveClan(pkg.id, cand));
        if (text !== undefined) return { text };
      }
    }
    return undefined;
  };
}
