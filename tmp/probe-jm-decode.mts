/**
 * 禁漫天堂（🎨🔞禁漫天堂 / jmcomicui.net）正文图片解密取证（2026-09-24）。
 *
 * 症状：正文图片是「错乱的一横条一横条」—— 站点把整图按 `num` 条横向切分后乱序存放，
 * 源规则 `ruleContent.imageDecode` 负责还原（Android 端正常）。
 *
 * 本探针回答三件事（不猜）：
 *   1. 源规则到底产出了什么图片 URL（含 `photos/<bookId>/<imgId>` 形态 —— 解密脚本靠它算 num）
 *   2. 真实图片字节是什么格式、多大（决定要不要真图像编解码）
 *   3. `decodeImage()` 在实际数据上返回什么（null = 回退原图 = 用户看到的错乱横条）
 *
 * 用法：pnpm exec tsx tmp/probe-jm-decode.mts [关键词] [第几章=0]
 */
import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const KW = process.argv[2] ?? '无翼';
const CH = Number(process.argv[3] ?? 0);

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8')) as Record<string, unknown>;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error(`compile 失败: ${JSON.stringify(compiled.issues)}`);
const rule = compiled.rule;
console.log(`源: ${raw['bookSourceName']} | ${raw['bookSourceUrl']}`);
console.log(`imageDecode 长度: ${String(rule.ruleContent?.imageDecode ?? '').length}`);

const srcHeader = JSON.parse(String(raw['header'] ?? '{}')) as Record<string, string>;
const reqs: Array<{ method: string; url: string; status: number; len: number; ct: string }> = [];

const ctx = {
  reqId: 'probe-jm',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string>; method?: string; body?: unknown; responseType?: string }) {
      const wantBuf = opts?.responseType === 'arraybuffer';
      const method = opts?.method ?? 'GET';
      const headers = { ...srcHeader, ...(opts?.headers ?? {}) };
      const r = await fetch(url, {
        method,
        headers,
        ...(typeof opts?.body === 'string' ? { body: opts.body } : {}),
        signal: AbortSignal.timeout(30_000),
        redirect: 'follow',
      });
      if (wantBuf) {
        const buf = Buffer.from(await r.arrayBuffer());
        reqs.push({ method, url, status: r.status, len: buf.length, ct: r.headers.get('content-type') ?? '' });
        return {
          status: r.status,
          headers: { 'content-type': r.headers.get('content-type') ?? '' },
          body: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
          url,
        };
      }
      const t = await r.text();
      reqs.push({ method, url, status: r.status, len: t.length, ct: r.headers.get('content-type') ?? '' });
      return { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: t, url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const eng = new LegadoEngine();

// ── ① 搜索 ────────────────────────────────────────────────────────────────
let book: Record<string, unknown> | undefined;
try {
  const res = (await eng.search(rule, { action: 'search', keyword: KW }, ctx)) as unknown as {
    items?: Array<{ payload?: Record<string, unknown> }>;
  };
  console.log(`\n【搜索】items=${res.items?.length ?? 0}`);
  book = res.items?.[0]?.payload;
  if (book) console.log('  首条:', JSON.stringify(book).slice(0, 220));
} catch (e) {
  console.log('【搜索 抛错】', String((e as Error).message).slice(0, 160));
}

// 搜索不通就用发现页（漫画源常见只有 explore）
if (!book) {
  try {
    const home = (await eng.home(rule, { action: 'home' }, ctx)) as unknown as {
      items?: Array<{ payload?: Record<string, unknown> }>;
      filters?: Array<{ key: string; options: Array<{ name: string; value?: string; header?: boolean }> }>;
    };
    const g = home.filters?.[0];
    const opt = g?.options?.find((o) => o.value && !o.header);
    console.log(`\n【发现页】items=${home.items?.length ?? 0} | 首分类=${opt?.name ?? '(无)'}`);
    if (!home.items?.length && g && opt) {
      const cat = (await eng.category(rule, { action: 'category', filters: { [g.key]: opt.value }, page: 1 }, ctx)) as unknown as {
        items?: Array<{ payload?: Record<string, unknown> }>;
      };
      console.log(`  分类 items=${cat.items?.length ?? 0}`);
      book = cat.items?.[0]?.payload;
    } else {
      book = home.items?.[0]?.payload;
    }
    if (book) console.log('  首条:', JSON.stringify(book).slice(0, 200));
  } catch (e) {
    console.log('【发现页 抛错】', String((e as Error).message).slice(0, 160));
  }
}
if (!book) { console.log('\n★ 拿不到书，终止'); process.exit(0); }

// ── ② 详情 + 目录 ─────────────────────────────────────────────────────────
let chapter: Record<string, unknown> | undefined;
try {
  const det = (await eng.detail(rule, { action: 'detail', id: JSON.stringify(book) }, ctx)) as unknown as {
    title?: string;
    chapters?: Array<Record<string, unknown>>;
  };
  console.log(`\n【详情】title=${JSON.stringify(det.title)} 章数=${det.chapters?.length ?? 0}`);
  chapter = det.chapters?.[CH];
  if (chapter) console.log(`  第${CH}章:`, JSON.stringify(chapter).slice(0, 220));
} catch (e) {
  console.log('【详情 抛错】', String((e as Error).message).slice(0, 200));
}
if (!chapter) { console.log('\n★ 拿不到章节，终止'); process.exit(0); }

// ── ③ 正文（图片 URL 从哪来）───────────────────────────────────────────────
let images: string[] = [];
try {
  const ct = (await eng.content(rule, { action: 'content', id: JSON.stringify(chapter) }, ctx)) as unknown as {
    paragraphs?: string[];
    imageStyle?: string;
    imageDecode?: boolean;
  };
  const all = (ct.paragraphs ?? []).join('\n');
  images = [...all.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]!).filter(Boolean);
  if (!images.length) images = [...all.matchAll(/https?:\/\/[^\s"'<>]+\.(?:jpg|jpeg|png|webp|gif)/gi)].map((m) => m[0]);
  console.log(`\n【正文】段落=${ct.paragraphs?.length ?? 0} | imageDecode 标记=${ct.imageDecode} | imageStyle=${JSON.stringify(ct.imageStyle)}`);
  console.log(`  图片数=${images.length}`);
  images.slice(0, 5).forEach((u, i) => console.log(`   [${i}] ${u}`));
} catch (e) {
  console.log('【正文 抛错】', String((e as Error).message).slice(0, 200));
}
if (!images.length) { console.log('\n★ 正文里没有图片 URL，终止'); process.exit(0); }

// ── ④ 取真实字节 + 看图片形态 ──────────────────────────────────────────────
const HEADERS = { ...srcHeader } as Record<string, string>;
const sniff = (b: Buffer): string => {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (b.slice(0, 3).toString('ascii') === 'GIF') return 'gif';
  return `未知(${b.slice(0, 8).toString('hex')})`;
};
/** JPEG 尺寸（扫 SOF 段）—— 用来验证「切条」假设：高度应是条数的整数倍左右 */
function jpegSize(b: Buffer): { w: number; h: number } | null {
  let i = 2;
  while (i < b.length - 9) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

const urls = images.slice(0, 2);
for (const u of urls) {
  console.log(`\n──── ${u.slice(0, 130)}`);
  let bytes: Uint8Array | null = null;
  try {
    const r = await fetch(u, { headers: HEADERS, signal: AbortSignal.timeout(30_000), redirect: 'follow' });
    const buf = Buffer.from(await r.arrayBuffer());
    console.log(`   HTTP ${r.status} | ${r.headers.get('content-type')} | ${buf.length} 字节 | 魔数=${sniff(buf)}`);
    if (sniff(buf) === 'jpeg') console.log(`   尺寸=${JSON.stringify(jpegSize(buf))}`);
    bytes = new Uint8Array(buf);
  } catch (e) {
    console.log(`   取图抛错: ${String((e as Error).message).slice(0, 100)}`);
    continue;
  }
  // 解密脚本入参的 src 形态：正则 `/photos\/(\d+)?\/(\d+)?/`
  const mac = u.match(/photos\/(\d+)?\/(\d+)?/);
  console.log(`   正则 /photos\\/(\\d+)?\\/(\\d+)?/ → ${mac ? `bookId=${mac[1]} imgId=${mac[2]}` : '(不匹配 → bookId=undefined ⇒ Number(undefined)=NaN)'}`);
  // ⑤ 真跑解密
  try {
    const out = await eng.decodeImage(rule, { url: u, bytes }, ctx);
    console.log(`   decodeImage → ${out ? `✅ ${out.length} 字节，魔数=${sniff(Buffer.from(out))}` : '❌ null（= 回退原图 = 用户看到错乱横条）'}`);
  } catch (e) {
    console.log(`   decodeImage 抛错: ${String((e as Error).message).slice(0, 120)}`);
  }
}

console.log('\n【本探针发起的请求】');
for (const r of reqs.slice(0, 14)) console.log(`   ${r.method} ${r.status} len=${r.len} ${r.ct.split(';')[0]} ${r.url.slice(0, 110)}`);
