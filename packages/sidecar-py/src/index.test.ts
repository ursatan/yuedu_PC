/**
 * `@yuedu/sidecar-py` 用例（`#891` E 阶段）
 *
 * 跑的是**真实 CPython 子进程**：本机没有 Python 时 skip（而不是把失败赖给环境）。
 * 覆盖：就绪握手、ext 透传、四段方法、蜘蛛 print() 不打断行协议、requests 兼容层。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createPySidecar, isUsablePyAssets, resolvePython } from './index';

const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS = resolve(HERE, '..', 'assets');

function hasPython(): boolean {
  for (const [cmd, args] of [['python', []], ['python3', []], ['py', ['-3']]] as const) {
    const r = spawnSync(cmd, [...args, '--version'], { encoding: 'utf8', timeout: 8_000 });
    if (r.status === 0 && /Python 3\.\d+/.test(`${r.stdout}${r.stderr}`)) return true;
  }
  return false;
}

const PY = hasPython();

const SPIDER = `# -*- coding: utf-8 -*-
from base.spider import Spider
import json

class Spider(Spider):
    def init(self, extend=""):
        print("init-noise", extend)
        self.ext = extend

    def homeContent(self, filter):
        print("home-noise")
        return {"class": [{"type_id": "1", "type_name": "电影"}],
                "list": [{"vod_id": "v1", "vod_name": self.ext or "片名"}]}

    def categoryContent(self, tid, pg, filter, extend):
        return {"page": pg, "pagecount": 2,
                "list": [{"vod_id": "c" + str(pg), "vod_name": "C" + str(tid),
                          "filters": extend}]}

    def detailContent(self, ids):
        return {"list": [{"vod_name": "片名", "vod_play_from": "线路A",
                          "vod_play_url": "第1集$http://x/a.m3u8#第2集$http://x/b.m3u8"}]}

    def searchContent(self, key, quick, pg="1"):
        return {"list": [{"vod_id": "s", "vod_name": key}], "page": pg}

    def playerContent(self, flag, id, vipFlags):
        return {"parse": 0, "url": "http://x/a.m3u8", "header": {"Referer": "http://x/"}}
`;

test('资产齐全（runner.py + base/spider.py）', () => {
  assert.equal(isUsablePyAssets(ASSETS), true);
});

test('解析 CPython：本机或环境能找到 3.8+', async (t) => {
  if (!PY) return t.skip('本机没有 Python 3.8+');
  const rt = await resolvePython({ allowDownload: false });
  assert.match(rt.version, /Python 3\.\d+\./);
});

test('四段调用：ext 透传、print 不打断协议、方法签名', async (t) => {
  if (!PY) return t.skip('本机没有 Python 3.8+');
  const dir = mkdtempSync(join(tmpdir(), 'yuedu-py-test-'));
  const script = join(dir, 'demo.py');
  writeFileSync(script, SPIDER, 'utf8');
  const sc = createPySidecar({ assetsDir: ASSETS, scriptPath: script, cacheDir: join(dir, 'cache'), crypto: false });
  try {
    await sc.start();
    const home = JSON.parse(await sc.call({ method: 'homeContent', args: [true], extend: 'EXT' }));
    assert.equal(home.list[0].vod_name, 'EXT');

    const cat = JSON.parse(await sc.call({
      method: 'categoryContent', args: ['1', '2', true, { year: '2024' }], extend: 'EXT',
    }));
    assert.equal(cat.page, '2');
    assert.equal(cat.list[0].vod_name, 'C1');
    assert.deepEqual(cat.list[0].filters, { year: '2024' });

    const detail = JSON.parse(await sc.call({ method: 'detailContent', args: [['v1']], extend: 'EXT' }));
    assert.equal(detail.list[0].vod_play_from, '线路A');

    const search = JSON.parse(await sc.call({ method: 'searchContent', args: ['关键词', false, '3'], extend: 'EXT' }));
    assert.equal(search.page, '3');
    assert.equal(search.list[0].vod_name, '关键词');

    const play = JSON.parse(await sc.call({ method: 'playerContent', args: ['flag', 'http://x/p', []], extend: 'EXT' }));
    assert.equal(play.url, 'http://x/a.m3u8');
  } finally {
    sc.dispose();
  }
});

test('requests 兼容层：params / headers / json / gzip / Session.proxies', async (t) => {
  if (!PY) return t.skip('本机没有 Python 3.8+');
  const srv = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (u.pathname === '/gz') {
      // 红果实测：服务端回 `Content-Encoding: gzip`（键首字母大写），旧实现按小写取不到 ⇒ 正文乱码
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(gzipSync(Buffer.from('{"gz":1}', 'utf8')));
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ q: u.searchParams.get('a'), t: req.headers['x-t'] ?? '' }));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const port = (srv.address() as { port: number }).port;
  try {
    const rt = await resolvePython({ allowDownload: false });
    const code = [
      'import sys, json',
      `sys.path.insert(0, ${JSON.stringify(ASSETS)})`,
      'import requests',
      `r = requests.get("http://127.0.0.1:${port}/x", params={"a": "1"}, headers={"X-T": "v"})`,
      `gz = requests.get("http://127.0.0.1:${port}/gz")`,
      's = requests.Session()',
      'print(json.dumps({"q": r.json(), "gz": gz.text, "proxies": s.proxies, "verify": s.verify}, ensure_ascii=False))',
    ].join('\n');
    const out = await promisify(execFile)(rt.exe, [...rt.prefix, '-c', code], { timeout: 20_000 });
    assert.deepEqual(JSON.parse(String(out.stdout).trim()), {
      q: { q: '1', t: 'v' }, gz: '{"gz":1}', proxies: {}, verify: true,
    });
  } finally {
    await new Promise<void>((ok) => srv.close(() => ok()));
  }
});
