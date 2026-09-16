/**
 * electron-builder 打包前准备：把运行所需资源拷入 apps/desktop。
 *  - web-dist/   前端构建产物（服务端 YUEDU_WEB_DIST 指向）
 *  - book-482/   源工作集（YUEDU_BOOK_DIR）
 *  - cms/        CMS 源（YUEDU_CMS_DIR）
 * server-bundle.mjs / xhr-sync-worker.js 由 build-server.sh 产出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');

function copyDir(src, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true });
}

// web 前端产物（未构建则现构建）
const webDist = path.join(root, 'apps/web/dist');
if (!fs.existsSync(path.join(webDist, 'index.html'))) {
  execFileSync('pnpm', ['--filter', '@yuedu/web', 'exec', 'vite', 'build'], { cwd: root, stdio: 'inherit', shell: true });
}
copyDir(webDist, path.join(here, 'web-dist'));

// 源工作集（剔除索引等非源文件）
copyDir(path.join(root, 'data/sources/book-482'), path.join(here, 'book-482'));
for (const f of fs.readdirSync(path.join(here, 'book-482'))) {
  if (f.startsWith('_')) fs.rmSync(path.join(here, 'book-482', f));
}

// CMS 源
const cmsDir = path.join(root, 'apps/server/sources/cms');
if (fs.existsSync(cmsDir)) copyDir(cmsDir, path.join(here, 'cms'));

console.log('打包资源就绪：web-dist / book-482 / cms 已拷入 apps/desktop');
