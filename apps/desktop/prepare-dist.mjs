/**
 * electron-builder 打包前准备：把运行所需资源拷入 apps/desktop。
 *  - web-dist/   前端构建产物（服务端 YUEDU_WEB_DIST 指向）
 *  - ~~book-482/~~  已退役（）：开发构建也不再拷源，源只存在于 data/yuedu.db
 *  - cms/        CMS 源目录（历史遗留，仅开发/测试构建清理用，服务端不再读取）
 * server-bundle.mjs / xhr-sync-worker.js 由 build-server.mjs 产出。
 *
 * ## ★★ 发布模式（`YUEDU_RELEASE=1`，用户 2026-09-28 明确要求）
 * **发布的 server / web / PC 三端都不得携带任何书源 / 影视源** —— 源只能由用户自己导入或新建
 * （吸取 Legado 的教训：源随包分发会带来法律与维护双重麻烦）。
 * 因此发布模式下：
 *   ① **不拷**源目录；② **主动删掉**上一次开发构建可能残留的 `book-482/` 与 `cms/`
 *      （否则「这次没拷」会被上次的残留悄悄补上 —— 这正是最容易漏的一步）；
 *   ③ 打印醒目提示。
 * 缺源目录是**正常且受支持**的状态：源只从 `data/yuedu.db` 的 `sources` 表读取，
 * 桌面端也不再注入 `YUEDU_BOOK_DIR`/`YUEDU_CMS_DIR` ⇒ 应用照常启动、源列表为空。
 *
 * 用法：
 *   开发构建（默认，带源）  node apps/desktop/prepare-dist.mjs
 *   发布构建（不带任何源）  YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
/** 发布模式：不携带任何源 */
const RELEASE = ['1', 'true', 'yes'].includes(String(process.env.YUEDU_RELEASE ?? '').toLowerCase());

function copyDir(src, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true });
}

/**
 * web 前端产物：**每次打包都重新构建**。
 *
 * 早先是「dist 不存在才构建」⇒ 11/9 20:24 构建的旧 dist（还在调 small-* API）
 * 被原样拷进 release-818，而 desktop 侧已换成 float-* ⇒ 实机「歌词窗正常、小窗打不开，
 * 提示 desktop-shell-outdated」。版本一代不一致的坑必须从**构建**这一层堵住。
 */
const webDist = path.join(root, 'apps/web/dist');
execFileSync('pnpm', ['--filter', '@yuedu/web', 'exec', 'vite', 'build'], { cwd: root, stdio: 'inherit', shell: true });
/**
 * R93：**`.gz` 副本必须一起进包**。
 *
 * 桌面端走的正是这份 `web-dist/`（`YUEDU_WEB_DIST` 指它），而 `static-serve.ts` 只在
 * 同目录存在 `<file>.gz` 时才压缩下发 ⇒ 少了这一步，发布包等于没做压缩（弱网首屏仍是 25.9 s 那一档）。
 * 这里显式再跑一次压缩脚本，而不是换成 `pnpm --filter @yuedu/web build`：后者还带首屏预算门，
 * 语义变化留给「发版路径绕过预算门」那条独立的债去处理，别混在压缩这一轮里。
 */
execFileSync(process.execPath, [path.join(root, 'apps', 'web', 'scripts', 'gzip-dist.mjs')], { cwd: root, stdio: 'inherit' });
copyDir(webDist, path.join(here, 'web-dist'));

// `#891` jar 路线：适配层资产（SpiderRunner.java + 桩）必须随包。
// 放 sidecar-assets/ 并在 package.json 里 asarUnpack —— `javac` 读不了 asar 虚拟文件系统。
const sidecarAssets = path.join(root, 'packages', 'sidecar-jvm', 'assets');
copyDir(sidecarAssets, path.join(here, 'sidecar-assets'));

// `#891` E：CPython 侧车资产（runner.py + base/ + requests/）同样不能进 asar。
const pySidecarAssets = path.join(root, 'packages', 'sidecar-py', 'assets');
copyDir(pySidecarAssets, path.join(here, 'sidecar-py-assets'));

const bookDest = path.join(here, 'book-482');
const cmsDest = path.join(here, 'cms');

/**
 * **D-15（R103）：把 `sharp` 的原生依赖闭包暂存到 `apps/desktop/node_modules/`。**
 *
 * 为什么必须「暂存」而不是只改 `package.json`：
 *  · `server-bundle.mjs` 由 esbuild `bundle: true` 产出，`sharp` 是 **external**
 *    （带 `.node` 与 libvips dll，打不进单文件，见 `build-server.mjs` 的注释）；
 *  · 打包版里 bundle 落在 `resources/app.asar.unpacked/server-bundle.mjs`，它 `import('sharp')`
 *    时 Node 只会沿**文件所在目录**向上找 `node_modules` ⇒ 必须正好出现在
 *    `resources/app.asar.unpacked/node_modules/sharp`；
 *  · `build.files` 是**显式白名单**（原来一条 `node_modules` 都没有），而 `asarUnpack` 只决定
 *    「已在 `files` 里的文件放不放 asar 外」⇒ 两条路都不通。**实测**：把
 *    `node_modules/sharp/**` 同时写进 `files` 与 `asarUnpack`，`--dir` 产物里仍然是空的
 *    （electron-builder 报 `no node modules returned while searching directories` —— 它按
 *    `dependencies` 收 node_modules，`apps/desktop` 没有生产依赖 ⇒ 显式 glob 被丢掉）。
 *  ⇒ 最终走 **`extraResources`**：`from: native-modules` → `to: app.asar.unpacked/node_modules`，
 *    与 asar / files 的两套收集逻辑完全解耦。
 *
 * 闭包怎么来的：`sharp@0.35` 的运行时依赖固定为 `@img/colour` / `detect-libc` / `semver`
 * + 平台包 `@img/sharp-win32-x64`（libvips 与 `.node` 都在里面）。pnpm 把这几项都以**同级软链**
 * 放在 `.pnpm/sharp@<ver>/node_modules/` 里，所以从 `sharp` 的真实目录往上一层就能全部找到。
 *
 * 代价（实测）：`sharp` 974,208 B + `@img/sharp-win32-x64` 20,037,659 B ⇒ 解包约 **+20 MiB**。
 * 用户 2026-12-24 拍板「做」：远期要让**局域网手机访问本机服务**，那时缩略图省的是跨网络流量
 * （桌面自己走 loopback 省不到，但手机端每张封面 55 kB → 11 kB）。
 *
 * 只打当前平台：发布目标只有 win32-x64（`electron-builder --win`），跨平台发布本就没做。
 */
const NATIVE_PACKAGES = ['sharp', '@img/colour', '@img/sharp-win32-x64', 'detect-libc', 'semver'];

/** 从 `<pkg>/dist/index.cjs` 这类入口向上找到「package.json 的 name 等于该包名」的目录 */
function findPackageDir(entry, name) {
  let dir = path.dirname(entry);
  for (;;) {
    const pj = path.join(dir, 'package.json');
    if (fs.existsSync(pj)) {
      try {
        if (JSON.parse(fs.readFileSync(pj, 'utf8')).name === name) return dir;
      } catch {
        /* 坏 package.json 继续向上找 */
      }
    }
    const up = path.dirname(dir);
    if (up === dir) throw new Error(`找不到 ${name} 的包目录（起点 ${entry}）`);
    dir = up;
  }
}

function dirBytes(dir) {
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
  }
  return total;
}

function stageNativeModules() {
  const req = createRequire(path.join(root, 'apps', 'server', 'package.json'));
  const sharpDir = findPackageDir(fs.realpathSync(req.resolve('sharp')), 'sharp');
  /** pnpm 把 sharp 的依赖同级软链在 `sharp/..`，直接取真实路径 */
  const depsRoot = path.dirname(sharpDir);
  const destRoot = path.join(here, 'native-modules');
  const rows = [];
  for (const name of NATIVE_PACKAGES) {
    const src = name === 'sharp' ? sharpDir : fs.realpathSync(path.join(depsRoot, name));
    const dest = path.join(destRoot, name);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // dereference：把 pnpm 的软链摊平成实文件，asar 打包不跟符号链接
    fs.cpSync(src, dest, { recursive: true, dereference: true });
    rows.push([name, dirBytes(dest)]);
  }
  const total = rows.reduce((n, r) => n + r[1], 0);
  for (const [name, bytes] of rows) console.log(`  [sharp] ${name.padEnd(24)} ${String(bytes).padStart(12)} B`);
  console.log(`  [sharp] 合计 ${String(total).padStart(12)} B（约 ${(total / 1024 / 1024).toFixed(1)} MiB）`);
  return total;
}

const nativeBytes = stageNativeModules();

if (RELEASE) {
  // ①②：不拷源，并清掉上一次开发构建的残留（不清就等于带源发布）
  let removed = 0;
  for (const d of [bookDest, cmsDest]) {
    if (fs.existsSync(d)) {
      fs.rmSync(d, { recursive: true, force: true });
      removed += 1;
    }
  }
  console.log(
    `打包资源就绪（★ 发布模式）：web-dist 已拷入；**未携带任何源**` +
      (removed ? `（已清掉 ${removed} 处上次开发构建残留）` : ''),
  );
  console.log('  ⚠️ 源由用户自行导入/新建；请确认 server/web/PC 三端产物内都搜不到书源文件。');
} else {
  /**
   * `#651` **开发模式也不再拷源目录**。
   *
   * 源现在只有一处：`data/yuedu.db` 的 `sources` 表；`#1042` 起**空库不铺底**（`data/seed/` 已废弃，
   * 任何代码都不读它）。继续拷「1 源 1 文件」目录，等于把已经退役的
   * **第二种存储形态**又带回产物里 —— 那正是「同一个源两处存、两套 id」的来源。
   */
  let cleaned = 0;
  for (const d of [bookDest, cmsDest]) {
    if (fs.existsSync(d)) {
      fs.rmSync(d, { recursive: true, force: true });
      cleaned += 1;
    }
  }
  console.log(
    '打包资源就绪（开发模式）：web-dist 已拷入；**不带任何源文件**' +
      (cleaned ? `（已清掉 ${cleaned} 处旧构建残留的源目录）` : ''),
  );
  console.log('  源由 data/yuedu.db 提供；空库启动即为空书架，源须自行导入（不再从 data/seed/ 铺底）。');
}

console.log(
  `  原生模块：sharp 闭包已暂存到 apps/desktop/native-modules（${(nativeBytes / 1024 / 1024).toFixed(1)} MiB）` +
    ' —— `extraResources` 会把它们放到 `app.asar.unpacked/node_modules`，打包版 `&w=` 缩略图可用；' +
    '`YUEDU_COVER_THUMB=0` 仍可整体退回原图。',
);
