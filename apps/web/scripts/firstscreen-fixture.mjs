#!/usr/bin/env node
/**
 * 首屏 LCP 的**确定性夹具服务**（R105 / D-17 方案 2）
 *
 * ## 为什么需要它
 * R92–R99 的压力档（400 kbps）数字一直在跳（25,924 → 8,496 → 10,912 ms），根因不是脚本不稳，
 * 而是**被度量的对象不稳**：慢档下首屏最慢的那块是「等上游接口超时后画的占位卡」，
 * 所以 LCP 衡量的是「上游多久不回」而不是「我们有多少字节」。指标不可归因 ⇒ 数字只能留档，不能当判据。
 *
 * 这个夹具把「被度量的东西」换成**完全本地、完全确定**的页面：
 *   · 1 张 hero 封面（LCP 元素，字节数由 `heroKb` 决定）+ N 张缩略封面（`covers` × `coverKb`）；
 *   · 图片是**按目标字节数精确补齐的 SVG**（尾部用注释补齐，尺寸与字节都固定）；
 *   · 没有任何上游请求、没有随机数、没有 `Date.now()`、没有 gzip ⇒ 同一组参数两次跑出的字节逐个相同。
 * 于是「改了多少字节 ⇒ LCP 变化多少」可测（判据 ③ 的 ±100 kB 就是靠 `--hero-kb` / `--pad-kb` 做 A/B）。
 *
 * ## 口径纪律（判据 ⑤：夹具参数不许随手改）
 * 默认值锁在 `FIXTURE_DEFAULTS`，`apps/web/tests/firstscreen-fixture-105.test.ts` 会值等比对；
 * 要改默认值必须同时改那条用例（于是「改口径」在 code review 里一定看得见）。
 *
 * ## 用法
 * ```bash
 * node apps/web/scripts/measure-firstscreen.mjs --fixture --json          # 单命令自起夹具并度量
 * node apps/web/scripts/firstscreen-fixture.mjs --port 8787              # 手工起一个，浏览器里看
 * ```
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';

/**
 * 夹具默认参数（**锁死在用例里**，见文件头「口径纪律」）。
 *
 * 量级解释：slow 档 400 kbps ≈ 51.2 kB/s，默认合计 ≈ 1 kB 页面 + 160 kB hero + 8×24 kB 缩略
 * ≈ 353 kB ≈ 6.9 s + RTT ⇒ LCP 落在 7–8 s，既不会撞 60 s 硬上限，也留得出 ±100 kB（≈ ±2 s）的分辨率。
 */
export const FIXTURE_DEFAULTS = Object.freeze({
  /** 缩略封面张数（不含 hero，页面总图数 = covers + 1） */
  covers: 8,
  /** 每张缩略封面的字节数（kB） */
  coverKb: 24,
  /** hero 封面字节数（kB）—— 它就是 LCP 元素 */
  heroKb: 160,
  /** 额外内联负载（kB）：只用于 A/B 制造「±100 kB 的改动」，默认 0 */
  padKb: 0,
});

/** hero 尺寸（CSS px）：面积必须大于缩略图，LCP 才稳定落在它身上 */
const HERO_W = 480;
const HERO_H = 640;
const THUMB_W = 240;
const THUMB_H = 320;

/**
 * 生成**精确 `bytes` 字节**的 SVG 封面。
 *
 * 为什么用 SVG 而不是 PNG：PNG 的字节数由压缩结果决定，想精确控制要改像素（画质/编码器版本一变就漂）；
 * SVG 可以在 `</svg>` 前插一段注释任意补齐，浏览器渲染 `<img src="*.svg">` 的路径与位图一致。
 */
function makeCover({ width, height, hue, bytes }) {
  const barW = Math.round(width * 0.8);
  const barH = Math.round(height * 0.1);
  const barX = Math.round(width * 0.1);
  const head =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="hsl(${hue} 42% 26%)"/>` +
    `<rect x="${barX}" y="${barX}" width="${barW}" height="${barH}" fill="hsl(${hue} 42% 62%)"/>`;
  const tail = '</svg>';
  const fixedBytes = Buffer.byteLength(`${head}<!---->${tail}`);
  const padLen = bytes - fixedBytes;
  if (padLen < 0) {
    throw new Error(`封面太小：目标 ${bytes} B < SVG 固定部分 ${fixedBytes} B（调大对应的 kB 参数）`);
  }
  return Buffer.from(`${head}<!--${'x'.repeat(padLen)}-->${tail}`, 'utf8');
}

/**
 * 生成夹具页面 HTML（ASCII-only：不依赖本机中文字体，渲染路径跨机器一致）。
 *
 * 结构刻意与「正文封面墙」同形：先 hero（LCP 元素），再 N 张缩略；`--pad-kb` 时在 `</body>` 前
 * 塞一段合法的 `application/json` 内联脚本 —— 它能真实占用下载字节，又不会被解析成布局。
 */
export function buildPage({ covers, padKb }) {
  const thumbs = Array.from(
    { length: covers },
    (_, i) => `<img class="thumb" src="/cover/t${i}.svg" width="${THUMB_W}" height="${THUMB_H}" alt="thumb ${i}">`,
  ).join('\n');
  const pad = padKb > 0 ? `<script type="application/json" id="pad">${`"${'x'.repeat(padKb * 1024)}"`}</script>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>firstscreen fixture</title>
<style>
  html,body{margin:0;background:#0b0f17;color:#e6edf3;font:600 18px/1.3 system-ui,sans-serif}
  header{padding:16px 24px;border-bottom:1px solid #1f2937}
  h1{margin:0;font-size:20px}
  main{display:grid;grid-template-columns:repeat(4,${THUMB_W}px);gap:16px;padding:24px;align-items:start}
  img{display:block}
  .hero{grid-column:span 2;grid-row:span 2;width:${HERO_W}px;height:${HERO_H}px}
  .thumb{width:${THUMB_W}px;height:${THUMB_H}px}
</style>
</head>
<body>
<header><h1>firstscreen fixture</h1></header>
<main id="wall">
<img class="hero" src="/cover/hero.svg" width="${HERO_W}" height="${HERO_H}" alt="hero">
${thumbs}
</main>
${pad}
</body>
</html>`;
}

/** 参数校验（命令行与直接调用共用）：整数、下限、上限都卡死，避免「跑出个不可比的数字」 */
function normalize(opts = {}) {
  const pick = (key, min) => {
    const raw = opts[key] ?? FIXTURE_DEFAULTS[key];
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min) {
      throw new Error(`夹具参数 ${key} 必须是 ≥${min} 的整数（拿到 ${JSON.stringify(raw)}）`);
    }
    return n;
  };
  return {
    covers: pick('covers', 1),
    coverKb: pick('coverKb', 1),
    heroKb: pick('heroKb', 1),
    padKb: pick('padKb', 0),
  };
}

/**
 * 起夹具服务（`port: 0` ⇒ 由系统分配，测试与度量都用这个，避免并行打架）。
 *
 * 返回 `{ url, meta, close() }`：`meta` 里是**实际字节**（page / hero / 每张缩略 / 合计），
 * 度量产物会原样带上，事后能复算出「这一跑到底传了多少」。
 */
export function startFixture(opts = {}) {
  const cfg = normalize(opts);
  const port = opts.port ?? 0;
  const host = opts.host ?? '127.0.0.1';

  const hero = makeCover({ width: HERO_W, height: HERO_H, hue: 210, bytes: cfg.heroKb * 1024 });
  const thumbs = Array.from({ length: cfg.covers }, (_, i) =>
    makeCover({ width: THUMB_W, height: THUMB_H, hue: (i * 37) % 360, bytes: cfg.coverKb * 1024 }),
  );
  const page = Buffer.from(buildPage(cfg), 'utf8');
  const meta = {
    ...cfg,
    images: cfg.covers + 1,
    pageBytes: page.length,
    heroBytes: hero.length,
    thumbBytes: thumbs[0]?.length ?? 0,
    totalBytes: page.length + hero.length + thumbs.reduce((s, b) => s + b.length, 0),
  };

  /** 所有响应都 `no-store`：度量脚本本身也关了缓存，两处一致才不会被缓存掩盖字节差异 */
  const send = (res, code, type, body) => {
    res.writeHead(code, {
      'content-type': type,
      'content-length': body.length,
      'cache-control': 'no-store',
    });
    res.end(res.req?.method === 'HEAD' ? undefined : body);
  };

  const server = http.createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    if (url === '/' || url === '/index.html') return send(res, 200, 'text/html; charset=utf-8', page);
    if (url === '/cover/hero.svg') return send(res, 200, 'image/svg+xml', hero);
    const m = /^\/cover\/t(\d+)\.svg$/.exec(url);
    if (m) {
      const idx = Number(m[1]);
      const body = thumbs[idx];
      if (body) return send(res, 200, 'image/svg+xml', body);
    }
    if (url === '/__meta') return send(res, 200, 'application/json', Buffer.from(JSON.stringify(meta)));
    if (url === '/favicon.ico') return send(res, 204, 'image/x-icon', Buffer.alloc(0));
    return send(res, 404, 'text/plain; charset=utf-8', Buffer.from('not found'));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actual = server.address().port;
      resolve({
        url: `http://${host}:${actual}`,
        meta,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

/** 直接跑（手工看夹具长什么样）：`node apps/web/scripts/firstscreen-fixture.mjs --port 8787 --hero-kb 160` */
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const argv = process.argv.slice(2);
  const num = (name, def) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : def;
  };
  const fx = await startFixture({
    covers: num('--covers', FIXTURE_DEFAULTS.covers),
    coverKb: num('--cover-kb', FIXTURE_DEFAULTS.coverKb),
    heroKb: num('--hero-kb', FIXTURE_DEFAULTS.heroKb),
    padKb: num('--pad-kb', FIXTURE_DEFAULTS.padKb),
    port: num('--port', 8787),
  });
  /**
   * `--json`：只吐**一行** `{"url":…,"meta":…}` —— 用例用它起独立进程核对字节
   * （TS 用例没法直接 import `.mjs`，走真实 CLI 反而更接近手工用法）。
   */
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ url: fx.url, meta: fx.meta })}\n`);
  } else {
    console.log(`夹具已起：${fx.url}/`);
    console.log(`  ${JSON.stringify(fx.meta)}`);
    console.log('  Ctrl+C 结束');
  }
}
