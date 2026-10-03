/**
 * `#252` **抓真实章节原文**用的脚本（复现「净化截断」）。
 *
 * 纪律：临时实例（换端口）+ **复制**的用户数据（DB / kv / 源目录副本）⇒ 不碰 3000、不改真数据。
 * 产物：tmp/repro-252/ch-<idx>.txt（引擎返回的**原始**段落，未经净化）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.SMOKE_PORT ?? 3499);
const APP = `http://127.0.0.1:${PORT}`;
const REPO = path.resolve('.');
const TMP = path.resolve('tmp/repro-252');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WANT = (process.env.WANT ?? '1,3,8').split(',').map((x) => Number(x.trim()));

async function main() {
  // ① 备好数据副本（源目录读副本，绝不写用户的 data/sources）
  const srcDir = path.join(TMP, 'sources', 'book-482');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.cpSync(path.join(REPO, 'data/sources/book-482'), srcDir, { recursive: true, force: true });
  if (!fs.existsSync(path.join(TMP, 'kv.json'))) fs.copyFileSync('data/kv.json', path.join(TMP, 'kv.json'));

  const log = fs.openSync(path.join(TMP, 'server.txt'), 'a');
  const server = spawn(process.execPath, [path.join(REPO, 'apps/desktop/server-bundle.mjs')], {
    cwd: REPO,
    env: {
      ...process.env, PORT: String(PORT), YUEDU_DATA_DIR: TMP,
      YUEDU_KV_FILE: path.join(TMP, 'kv.json'), YUEDU_BOOK_DIR: srcDir,
      YUEDU_CMS_DIR: path.join(REPO, 'apps/server/sources/cms'),
      YUEDU_COOKIES_FILE: path.join(TMP, 'cookies.json'),
    },
    stdio: ['ignore', log, log],
  });

  try {
    let up = false;
    for (let i = 0; i < 300; i += 1) {
      try { const r = await fetch(APP + '/api/diag', { signal: AbortSignal.timeout(900) }); if (r.ok) { up = true; break; } } catch {}
      await sleep(400);
    }
    if (!up) throw new Error('实例没起来：\n' + (fs.readFileSync(path.join(TMP, 'server.txt'), 'utf8').slice(-800) || '(空)'));
    console.log('实例已启动');

    // ② 书 payload 从 DB 副本导出的文件读（脚本内不再拉起 python —— 本机 spawn 会 EBUSY）
    const book = JSON.parse(fs.readFileSync(path.join(TMP, 'book.json'), 'utf8'));
    console.log('书：', book.name, '· 源', book.origin);

    const run = async (action, id, extra) => {
      const r = await fetch(APP + '/api/run', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceId: book.origin, action, id, extra }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(`${action} 失败 ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
      return j;
    };

    const d = await run('detail', JSON.stringify(book.payload));
    const chs = d?.chapters ?? [];
    console.log('目录章数：', chs.length);
    if (!chs.length) throw new Error('目录为空：' + JSON.stringify(d).slice(0, 400));

    for (const idx of WANT) {
      const ch = chs[idx];
      if (!ch) { console.log(`第 ${idx} 章不存在`); continue; }
      const c = await run('content', JSON.stringify(ch.payload ?? {}));
      const paras = c?.paragraphs ?? [];
      const text = paras.join('\n');
      fs.writeFileSync(path.join(TMP, `ch-${idx}.txt`), text, 'utf8');
      console.log(`第 ${idx + 1} 章「${ch.title}」：${paras.length} 段 / ${text.length} 字 ⇒ ch-${idx}.txt`);
      await sleep(600);
    }
  } finally {
    try { server.kill(); } catch {}
  }
}

main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
