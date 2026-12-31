/**
 * 首屏预算脚本（`scripts/check-bundle-budget.mjs`）的回归锁（R24）。
 *
 * 这套用例**不跑真实构建**：用临时目录造 `dist/index.html` + 几个小文件，直接执行脚本，
 * 断言「哪些文件算首屏」以及退出码 —— 这样改门槛口径时不会悄悄把 prefetch / 动态 chunk 算进来。
 *
 * 五条：① 入口 + 2 个 modulepreload 都计入；② `rel="prefetch"` 不计入；
 *      ③ 没有被 index.html 引用的动态 chunk 不计入；④ 门槛边界（=门槛 ok，+1 字节超标）；
 *      ⑤ 缺 `index.html` ⇒ exit 2 且报错文本点名它。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-bundle-budget.mjs');

/** 与脚本内门槛保持一致（故意写死：门槛变了这里必须跟着改，避免「脚本改了用例没改」） */
const RAW_LIMIT = 2_621_440;
const GZIP_LIMIT = 819_200;

interface Fixture {
  dir: string;
  dist: string;
  cleanup: () => void;
}

function makeDist(html: string, assets: Record<string, number>): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu-budget-'));
  const dist = join(dir, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), html);
  for (const [name, size] of Object.entries(assets)) {
    writeFileSync(join(dist, 'assets', name), 'a'.repeat(size));
  }
  return { dir, dist, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function run(dist: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [SCRIPT, '--dist', dist, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function jsonOf(stdout: string): {
  rawBytes: number;
  gzipBytes: number;
  files: { file: string; rawBytes: number; gzipBytes: number }[];
  limits: { rawBytes: number; gzipBytes: number };
  ok: boolean;
} {
  return JSON.parse(stdout);
}

test('① 入口 script + 2 个 modulepreload ⇒ 三个文件都计入首屏', (t) => {
  const fx = makeDist(
    '<!doctype html><html><head>' +
      '<link rel="modulepreload" crossorigin href="/assets/vendor-vue-aaa.js">' +
      '<link rel="modulepreload" crossorigin href="/assets/vendor-element-bbb.js">' +
      '<link rel="stylesheet" href="/assets/index-ccc.css">' +
      '</head><body><div id="app"></div>' +
      '<script type="module" crossorigin src="/assets/index-ddd.js"></script>' +
      '</body></html>',
    { 'vendor-vue-aaa.js': 1000, 'vendor-element-bbb.js': 2000, 'index-ddd.js': 3000, 'index-ccc.css': 4000 },
  );
  t.after(fx.cleanup);

  const r = run(fx.dist, '--json');
  assert.equal(r.status, 0, r.stderr);
  const out = jsonOf(r.stdout);
  assert.deepEqual(
    out.files.map((f) => f.file).sort(),
    ['assets/index-ddd.js', 'assets/vendor-element-bbb.js', 'assets/vendor-vue-aaa.js'],
    'CSS（stylesheet）不属首屏 closure：口径只算 entry + modulepreload',
  );
  assert.equal(out.rawBytes, 6000);
  assert.equal(out.limits.rawBytes, RAW_LIMIT);
  assert.equal(out.limits.gzipBytes, GZIP_LIMIT);
  assert.equal(out.ok, true);
});

test('② rel="prefetch" 不计入首屏', (t) => {
  const fx = makeDist(
    '<!doctype html><html><head>' +
      '<link rel="prefetch" href="/assets/prefetch-eee.js">' +
      '<link rel="preload" as="style" href="/assets/preload-fff.css">' +
      '<script type="module" src="/assets/index-ggg.js"></script>' +
      '</head><body></body></html>',
    { 'prefetch-eee.js': 5000, 'preload-fff.css': 5000, 'index-ggg.js': 700 },
  );
  t.after(fx.cleanup);

  const r = run(fx.dist, '--json');
  assert.equal(r.status, 0, r.stderr);
  const out = jsonOf(r.stdout);
  assert.deepEqual(out.files.map((f) => f.file), ['assets/index-ggg.js']);
  assert.equal(out.rawBytes, 700, 'prefetch / preload 的体积不能进首屏总量');
});

test('③ 没被 index.html 引用的动态 chunk 不计入首屏', (t) => {
  const fx = makeDist(
    '<!doctype html><html><head><script type="module" src="/assets/index-hhh.js"></script></head><body></body></html>',
    { 'index-hhh.js': 100, 'WorkshopView-iii.js': 9000, 'vendor-editor-jjj.js': 9000 },
  );
  t.after(fx.cleanup);

  const r = run(fx.dist, '--json');
  assert.equal(r.status, 0, r.stderr);
  const out = jsonOf(r.stdout);
  assert.deepEqual(out.files.map((f) => f.file), ['assets/index-hhh.js']);
  assert.equal(out.rawBytes, 100, '只有 index.html 里显式引用的 entry/modulepreload 才算首屏');
});

test('④ 门槛边界：刚好等于门槛 ok，+1 字节超标 exit 1', (t) => {
  /**
   * R31：closure 边界改用**多块拼到门槛**的形态 —— R31 新增了 per-chunk 上限
   * （`index-*.js`、`vendor-element-*.js ≤ 220,000`），把 2.5 MB 全塞进
   * 一个 `index-*.js` 的旧 fixture 会被单块门槛先拦下，测不到 closure 边界。
   * 各块都取到「刚好等于单块上限」，剩下一块（vendor-vue 无单块上限）补齐到 closure 门槛。
   *
   * R33：`index` 上限由 830,000 收到 **500,000**（阅读器 / 播放器 / 导入对话框异步化后，
   * 入口实测 360,568 B，830,000 已形同虚设）。这里跟着改常量，否则用例④测的就不是真门槛了。
   */
  const CHUNK_INDEX = 500_000;
  const CHUNK_ELEMENT = 220_000;
  const boundary = (extra: number) =>
    makeDist(
      `<html><head>` +
        `<link rel="modulepreload" href="/assets/vendor-element-kkk.js">` +
        `<link rel="modulepreload" href="/assets/vendor-vue-kkk.js">` +
        `<script type="module" src="/assets/index-kkk.js"></script>` +
        `</head><body></body></html>`,
      {
        'index-kkk.js': CHUNK_INDEX,
        'vendor-element-kkk.js': CHUNK_ELEMENT,
        'vendor-vue-kkk.js': RAW_LIMIT - CHUNK_INDEX - CHUNK_ELEMENT + extra,
      },
    );

  const atLimit = boundary(0);
  t.after(atLimit.cleanup);
  const ok = run(atLimit.dist, '--json');
  assert.equal(ok.status, 0, `raw 恰好 ${RAW_LIMIT} B 应达标：${ok.stderr}`);
  assert.equal(jsonOf(ok.stdout).ok, true);

  const overLimit = boundary(1);
  t.after(overLimit.cleanup);
  const over = run(overLimit.dist, '--json');
  assert.equal(over.status, 1, 'raw 超 1 字节必须 exit 1');
  const out = jsonOf(over.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.rawBytes, RAW_LIMIT + 1);

  // 人读格式下要能看见明细表与「超出」字样（超标时怎么查，见 developer-guide「首屏预算」）
  const human = run(overLimit.dist);
  assert.equal(human.status, 1);
  assert.match(human.stderr, /超出 raw/);
  assert.match(human.stderr, /index-kkk\.js/);
});

test('⑤ 缺 index.html ⇒ exit 2 且报错点名 index.html', (t) => {
  const fx = makeDist('<html></html>', {});
  t.after(fx.cleanup);
  rmSync(join(fx.dist, 'index.html'));

  const r = run(fx.dist);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /index\.html/);
  assert.match(r.stderr, /pnpm --filter @yuedu\/web build/);

  // 连 dist 目录都没有（未构建）也是 exit 2
  const empty = mkdtempSync(join(tmpdir(), 'yuedu-budget-empty-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const missing = run(join(empty, 'dist'));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /dist 不存在/);
});
