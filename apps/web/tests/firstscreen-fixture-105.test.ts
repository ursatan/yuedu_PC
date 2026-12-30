/**
 * 首屏 LCP **确定性夹具**的锁（R105 / D-17 方案 2）—— 不启 Chrome、不连上游。
 *
 * 为什么要有这条用例：R92–R99 的压力档数字不可归因（慢档下 LCP 是「等上游超时的占位卡」），
 * 于是 R105 加了本地夹具。夹具唯一的价值是「同一组参数跑出来字节逐个相同」，
 * 一旦有人改默认参数、改补齐算法、或让页面带上外链，这个价值就没了 —— 以下用例就锁这四件事：
 *   ① 默认参数值等（改口径必须同时改用例，review 里一定看得见）；
 *   ② 两个独立进程产出的页面/封面**逐字节相同**，且长度等于 `meta` 自报的字节；
 *   ③ `--pad-kb` 是**真实字节**（+100 kB 就是 +102,400 B 左右），A/B 才可信；
 *   ④ 非法参数在**起浏览器之前**就 exit 2（否则一次手误要等 Chrome 起来才炸）。
 *
 * 走真实 CLI（`--json` 一行输出）而不是 import `.mjs`：TS 侧没有 `.mjs` 声明，
 * 而且这样连「命令行解析」一起锁了。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'scripts', 'firstscreen-fixture.mjs');
const MEASURE = join(ROOT, 'scripts', 'measure-firstscreen.mjs');

interface FixtureMeta {
  covers: number;
  coverKb: number;
  heroKb: number;
  padKb: number;
  images: number;
  pageBytes: number;
  heroBytes: number;
  thumbBytes: number;
  totalBytes: number;
}

const children: ChildProcess[] = [];
after(() => {
  for (const c of children) {
    try {
      c.kill();
    } catch {
      /* 已退出 */
    }
  }
});

/** 起一个夹具子进程（端口 0），拿它自报的 `{ url, meta }` */
function startFixture(...args: string[]): Promise<{ base: string; meta: FixtureMeta }> {
  const child = spawn(process.execPath, [FIXTURE, '--port', '0', '--json', ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`夹具 10 s 内没就绪：${buf}`)), 10_000);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      buf += d;
      const line = buf.split('\n').find((l) => l.trim().startsWith('{'));
      if (!line) return;
      clearTimeout(timer);
      try {
        const j = JSON.parse(line) as { url: string; meta: FixtureMeta };
        resolve({ base: j.url, meta: j.meta });
      } catch (e) {
        reject(e as Error);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`夹具提前退出（${code}）：${buf}`));
    });
  });
}

async function getBytes(url: string): Promise<{ len: number; buf: Buffer; type: string }> {
  const r = await fetch(url);
  const buf = Buffer.from(await r.arrayBuffer());
  return { len: Number(r.headers.get('content-length')), buf, type: r.headers.get('content-type') ?? '' };
}

test('R105 ① 夹具默认参数被锁死：covers 8 / coverKb 24 / heroKb 160 / padKb 0', async () => {
  const { meta } = await startFixture();
  assert.equal(meta.covers, 8, '缩略封面张数是判据的一部分（固定 N 张），改它必须同时改这条用例');
  assert.equal(meta.coverKb, 24);
  assert.equal(meta.heroKb, 160);
  assert.equal(meta.padKb, 0, '默认不许带额外内联负载，否则 LCP 与 R105 留档数字不可比');
  assert.equal(meta.images, meta.covers + 1, '页面总图数 = 缩略 + 1 张 hero');
  assert.equal(meta.heroBytes, 160 * 1024, 'hero 字节必须精确等于 heroKb×1024（LCP 元素就是它）');
  assert.equal(meta.thumbBytes, 24 * 1024);
});

test('R105 ② 两个独立进程产出逐字节相同的页面与封面（零外链、零上游）', async () => {
  const a = await startFixture();
  const b = await startFixture();
  const pa = await getBytes(`${a.base}/`);
  const pb = await getBytes(`${b.base}/`);
  assert.equal(pa.len, a.meta.pageBytes, 'content-length 必须等于 meta.pageBytes');
  assert.ok(pa.buf.equals(pb.buf), '同一组参数两次起服务，页面必须逐字节相同（否则 LCP 不可复现）');
  assert.equal(a.meta.pageBytes, b.meta.pageBytes);
  assert.equal(a.meta.totalBytes, a.meta.pageBytes + a.meta.heroBytes + a.meta.covers * a.meta.thumbBytes);

  const html = pa.buf.toString('utf8');
  const imgs = (html.match(/<img /g) ?? []).length;
  assert.equal(imgs, a.meta.images, '页面必须恰好渲染 covers+1 张图');
  assert.ok(!/https?:\/\//.test(html), '夹具页面不许出现绝对 URL（零上游是这个夹具存在的前提）');

  const hero = await getBytes(`${a.base}/cover/hero.svg`);
  assert.equal(hero.len, a.meta.heroBytes);
  assert.equal(hero.type, 'image/svg+xml');
  const t0 = await getBytes(`${a.base}/cover/t0.svg`);
  const tLast = await getBytes(`${a.base}/cover/t${a.meta.covers - 1}.svg`);
  assert.equal(t0.len, a.meta.thumbBytes);
  assert.equal(tLast.len, a.meta.thumbBytes, '每张缩略封面字节必须一致（否则 LCP 会随「哪张先到」漂）');
});

test('R105 ③ `--pad-kb` 是真实字节：+100 kB ⇒ 页面多出 ≈102,400 B（A/B 的可信前提）', async () => {
  const base = await startFixture();
  const padded = await startFixture('--pad-kb', '100');
  const p0 = await getBytes(`${base.base}/`);
  const p1 = await getBytes(`${padded.base}/`);
  const delta = p1.len - p0.len;
  assert.ok(delta >= 100 * 1024, `+100 kB 至少要多 102,400 B（实际 ${delta}）`);
  assert.ok(delta <= 100 * 1024 + 64, `补齐包装只允许 ±64 B 的额外开销（实际 ${delta}）`);
  assert.equal(padded.meta.pageBytes, p1.len);
  assert.equal(padded.meta.heroBytes, base.meta.heroBytes, 'pad 只加页面字节，不许动 hero');
});

test('R105 ④ 夹具参数非法 ⇒ 起浏览器之前就 exit 2（并报出是哪个参数）', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [MEASURE, '--fixture', '--json', ...args], { encoding: 'utf8' });
  for (const [args, needle] of [
    [['--covers', '0'], /covers/],
    [['--hero-kb', '-5'], /heroKb/],
    [['--pad-kb', 'abc'], /padKb/],
  ] as const) {
    const r = run(...args);
    assert.equal(r.status, 2, `非法参数必须 exit 2（${args.join(' ')} ⇒ ${r.status}）：${r.stdout}${r.stderr}`);
    assert.match(r.stderr, needle);
    assert.match(r.stderr, /FIXTURE_DEFAULTS|默认/, '报错要带上默认值，便于立刻改回可比口径');
  }
});

test('R105 ⑤ 静态锁：两模式并存（`--fixture` 与 `--url`），且校验先于 launchChrome', () => {
  const src = readFileSync(MEASURE, 'utf8');
  assert.match(src, /firstscreen-fixture\.mjs/, '度量脚本必须复用同一个夹具实现');
  assert.match(src, /--fixture/, '夹具模式的开关名不许改');
  assert.match(src, /目标不可达/, '真实上游模式的 SKIP 分支必须保留（判据 ④：留档不作判据）');
  assert.match(src, /lcpSpreadPct/, '波动百分比要落进产物，判据 ② 才不用手算');
  const validate = src.indexOf('夹具参数非法');
  const chrome = src.indexOf('launchChrome({');
  assert.ok(validate > 0 && chrome > 0 && validate < chrome, '参数校验必须排在 launchChrome 之前');
});
