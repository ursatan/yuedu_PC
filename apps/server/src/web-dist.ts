/**
 * 前端构建产物目录（`apps/web/dist`）的解析 —— **纯函数，无副作用**（便于回归测试）。
 *
 * ⚠️ **不能再用 `__dirname` 的相对默认值**（2026-09-23 修，用户实测 ③）：
 * 源码布局下 `apps/server/src/../../web/dist` = `apps/web/dist` ✅，
 * 但服务端会被 `apps/desktop/build-server.sh` 打包成 **`apps/desktop/server-bundle.mjs`**，
 * 此时 `__dirname` = `apps/desktop` ⇒ 解析到 `F:\yuedu_PC\web\dist`（不存在）
 * ⇒ `/*` 路由永远走 `FALLBACK_HTML`，用户看到「EngineHub 聚合搜索（最小演示页）」。
 *
 * 现在按**候选列表探测**第一个含 `index.html` 的目录，并且**每次请求重新调用**：
 * 回退页的文案承诺「apps/web 构建后自动替换」——只有重新探测才兑现这句话（不必重启服务）。
 *
 * 优先级：环境变量 `YUEDU_WEB_DIST` > 探测候选。
 * 环境变量给了但目录不存在 → 返回 null（**不要**悄悄回落到别的目录：配置写错就该显式暴露）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 当前模块所在目录。
 *
 * 三种运行形态都要能算出来：
 *   · **打包产物** `apps/desktop/server-bundle.mjs`（esbuild `--format=esm` + node interop）→ 会注入 `__dirname`
 *   · **CJS**（`tsc` 产物 / `node` 直跑 `.js`）→ 有 `__dirname`
 *   · **纯 ESM**（`tsx` 直跑 `.ts`，例如单测）→ **没有** `__dirname`，只能走 `import.meta.url`
 *
 * 用 `typeof` 探测（未声明标识符用 `typeof` 不会抛），拿不到再退回 `process.cwd()`。
 */
const MODULE_DIR: string = (() => {
  if (typeof __dirname === 'string' && __dirname) return __dirname;
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();

export function resolveWebDist(): string | null {
  const fromEnv = process.env.YUEDU_WEB_DIST;
  if (fromEnv) {
    const p = path.resolve(fromEnv);
    return fs.existsSync(p) ? p : null;
  }
  const candidates = [
    path.resolve(MODULE_DIR, '../../web/dist'), // 源码布局：apps/server/src → apps/web/dist
    path.resolve(MODULE_DIR, '../web/dist'), // 打包布局：apps/desktop/server-bundle.mjs → apps/web/dist
    path.resolve(MODULE_DIR, 'web-dist'), // Electron 打包：resources/web-dist
    path.resolve(process.cwd(), 'apps/web/dist'), // 以仓库根为 cwd 启动
    path.resolve(process.cwd(), 'web/dist'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'index.html'))) return c;
  }
  return null;
}
