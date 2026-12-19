/**
 * R24「首屏预算达标不是靠挪口径」的回归锁（纯文本断言，不挂载组件）。
 *
 * 为什么需要：把组件改成 `defineAsyncComponent` 很容易变成**假达标** ——
 * 只要把整块 UI 用 `v-if` 从模板里摘掉，字节自然就出了首屏 closure，但用户一打开还是白等。
 * 所以这里逐条锁住「真延迟」必须同时成立的形态：
 *  ① `stores/audio.ts`：hls.js 只留 `import type`，播放时才 `await import()`，且失败有 toast；
 *  ② `MainLayout.vue`：播放器浮窗异步 + `v-if="player.open || everOpened"` +
 *     首帧后 `requestIdleCallback` 空闲预取 + `onError` 重试一次（attempts <= 1）；
 *  ③ `ReaderOverlay.vue` / `SiteCustomizeDialog.vue`：站点定制与 CodeMirror 两层异步，
 *     且都有 `onError` 重试（点开不能让用户看到空白）。
 *  ④ `MainLayout.vue`：阅读浮层（R33 候选 A）异步 + `v-if="r.open || readerEverOpened"` +
 *     空闲预取 + `onError` 重试一次；「打开过不卸载」是因为阅读态里有分页几何 / 卷曲动画等实例状态。
 *
 * 这些是**源码契约**，改实现可以，但把 `everOpened` 去掉、或把预取删掉，用例必须响。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (p: string): string => readFileSync(join(SRC, p), 'utf8');

test('① stores/audio.ts：hls.js 只留类型，播放时 await import()，失败必须给可读提示', () => {
  const src = read('stores/audio.ts');
  assert.ok(/^import type HlsType from 'hls\.js';$/m.test(src), 'hls.js 必须是 `import type`（类型擦除，不进首屏）');
  assert.ok(!/^import Hls from 'hls\.js';$/m.test(src), '不许再静态 import hls.js 的运行时代码');
  assert.match(src, /await import\('hls\.js'\)/, '播放 m3u8 时才动态导入');
  assert.match(src, /toast\(msg, 'error'/, '导入失败必须 toast（不许静默）');
  assert.match(src, /throw new Error\(`\$\{msg\}：\$\{reason\}`\)/, '失败要抛带原因的错误给上层展示');
  // `rewriteHlsPlaylist` 等既有逻辑零改动：函数还在，且仍被 loadAndPlay 用
  assert.match(src, /rewriteHlsPlaylist/);
});

test('② MainLayout.vue：播放器异步 + everOpened 不卸载 + 空闲预取 + 200ms 提示 + 重试一次', () => {
  const src = read('layouts/MainLayout.vue');
  assert.match(src, /defineAsyncComponent\(\{/, '播放器必须是异步组件');
  assert.match(src, /import\('\.\.\/components\/PlayerOverlay\.vue'\)/, '异步 loader 指向 PlayerOverlay');
  // ★ 关键：不是靠 v-if 把浮层摘掉——一旦打开过就不再卸载
  assert.match(src, /<PlayerOverlay v-if="player\.open \|\| everOpened" \/>/, '模板必须是 v-if="player.open || everOpened"');
  assert.match(src, /everOpened\.value = true/, 'everOpened 打开后置真');
  assert.match(src, /requestIdleCallback/, '首帧后空闲预取');
  assert.match(src, /timeout: 3000/, 'requestIdleCallback 要有超时兜底（空闲不保证到来）');
  assert.match(src, /PLAYER_BOOT_HINT_MS = 200/, '纯转圈态上限 200ms');
  assert.match(src, /if \(attempts <= 1\)/, 'onError 只自动重试一次');
  assert.match(src, /toast\('播放器组件加载失败/, '失败给可读错误');
});

test('③ ReaderOverlay / SiteCustomizeDialog：两层异步都带重试，且不是模板摘除', () => {
  const reader = read('components/ReaderOverlay.vue');
  assert.match(reader, /const SiteCustomizeDialog = defineAsyncComponent\(\{/);
  assert.match(reader, /loader: \(\) => import\('\.\/SiteCustomizeDialog\.vue'\)/);
  assert.match(reader, /if \(attempts <= 1\)/, '站点定制 onError 重试一次');
  // 模板里仍是 v-if 真延迟（不打开就不渲染）
  assert.match(reader, /<SiteCustomizeDialog\s+v-if="siteDlgOpen"/, '调用点仍是 v-if="siteDlgOpen"');

  const dlg = read('components/SiteCustomizeDialog.vue');
  assert.match(dlg, /const CodeField = defineAsyncComponent\(\{/, 'CodeMirror 那一层也要异步（否则 vendor-editor 仍进首屏）');
  assert.match(dlg, /loader: \(\) => import\('\.\.\/CodeField\.vue'\)/);
  assert.match(dlg, /if \(attempts <= 1\)/, 'CodeField onError 重试一次');
});

test('④ MainLayout.vue：阅读浮层异步 + readerEverOpened 不卸载 + 空闲预取 + 重试一次（R33）', () => {
  const src = read('layouts/MainLayout.vue');
  // ★ 静态引入必须消失：留着它，ReaderOverlay 的 79 个独占模块会全部回到入口 chunk
  assert.ok(
    !/^import ReaderOverlay from '\.\.\/components\/ReaderOverlay\.vue';$/m.test(src),
    '不许再静态 import ReaderOverlay（候选 A 的全部收益都在这一行）',
  );
  assert.match(src, /const ReaderOverlay = defineAsyncComponent\(\{/, '阅读浮层必须是异步组件');
  assert.match(src, /const mod = await import\('\.\.\/components\/ReaderOverlay\.vue'\)/, '异步 loader 指向 ReaderOverlay');
  // ★ 关键：不是靠 v-if 把浮层摘掉 —— 一旦打开过就不再卸载（阅读态实例状态不能丢）
  assert.match(
    src,
    /<ReaderOverlay v-if="r\.open \|\| readerEverOpened" \/>/,
    '模板必须是 v-if="r.open || readerEverOpened"',
  );
  assert.match(src, /const readerEverOpened = ref\(false\)/, 'readerEverOpened 初值 false（首帧不拉 chunk）');
  assert.match(src, /readerEverOpened\.value = true/, 'readerEverOpened 打开后置真');
  // 空闲预取：同一个 requestIdleCallback 里必须有 ReaderOverlay 的 import()
  assert.match(src, /void import\('\.\.\/components\/ReaderOverlay\.vue'\)/, '首帧后空闲预取阅读器 chunk');
  assert.match(src, /readerChunk\.value === 'idle'/, '预取成功后标 ready（打开时不再闪加载态）');
  // 兜底：未就绪的可读提示 + 失败重试一次 + 可读错误（与 PlayerOverlay 同一份形态）
  assert.match(src, /v-if="r\.open && readerChunk !== 'ready'"/, 'chunk 未就绪且要开书时给可读提示');
  assert.match(src, /if \(attempts <= 1\)/, '阅读器 onError 只自动重试一次');
  assert.match(src, /toast\('阅读器组件加载失败/, '失败给可读错误');
});
