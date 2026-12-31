/**
 * R51（B10 第一批）**接线锁**：播放失败的「三按钮 + 错误优先于空态」。
 *
 * 为什么用源码锁而不是挂载断言：`PlayerOverlay` 要挂 `MediaPlayer`（artplayer + hls.js）与 pinia 会话，
 * jsdom 里起不来；这里锁的是**分支结构**（谁先渲染、按钮有哪些、点击接到哪个 store 动作），
 * 与 `packaging-files.test.mjs` 同类。真正的行为在真机播放页验证（回执 §7 已列）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, '../src/components/PlayerOverlay.vue'), 'utf8');

test('播放失败面板：三枚按钮都在，且各自接到「重解析 / 选集换线路 / 复制」', () => {
  assert.match(SRC, /data-pl-retry[^>]*@click="retryPlay\(\)"/, '重试按钮必须调 retryPlay');
  assert.match(SRC, /function retryPlay\(\)[\s\S]*?p\.playAt\(s\.index\)/, 'retryPlay 必须重解析当前集');
  assert.match(SRC, /data-pl-switch[^>]*@click="toggleList\(\)"/, '换线路 = 打开选集浮层');
  assert.match(SRC, /data-pl-copy[^>]*@click="copyFail\(\)"/, '复制错误按钮必须调 copyFail');
  assert.match(SRC, /navigator\.clipboard\?\.writeText/, '复制走 navigator.clipboard');
});

test('错误优先于空态：`failText` 有值就渲染失败面板，空态文案不再盖住真实原因', () => {
  assert.match(SRC, /const failText = computed\(\(\) => \(p\.loading \? '' : String\(p\.err \|\| ''\)\.trim\(\)\)\)/);
  assert.match(SRC, /v-if="failText" class="pl-fail"/);
  // 解析中只显示骨架，不显示错误（避免上一集的旧错）
  assert.match(SRC, /v-if="p\.loading"[\s\S]*?pl-skel/, '解析中要有骨架');
});

test('三枚按钮的触控高度 ≥32px（R55 起走按钮档 3：`--btn-h-3`）', () => {
  // R51 原来断言的是写死的 30px；R55 把按钮高度收敛成三档（22/26/32），30 不在档内 ⇒ 改 32（更合触控口径）
  assert.match(SRC, /\.pl-fail-actions \.btn\.sm \{[^}]*height: var\(--btn-h-3\)/, '失败按钮走按钮档 3（32px）');
});
