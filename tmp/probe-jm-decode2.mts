import { readFileSync } from 'node:fs';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const raw = JSON.parse(readFileSync('data/sources/book-482/https___jmcomicui.net.json', 'utf8')) as Record<string, unknown>;
const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
const ctx = {
  reqId: 't-jm', sourceId: String(raw['bookSourceUrl']), signal: new AbortController().signal,
  http: { async request() { return { status: 200, headers: {}, body: '', url: '' }; } },
  sandbox: { async eval() { return ''; } }, trace: createTraceSink(),
  variables: createVariableStore(), storage: createMemoryKeyValueStore(),
} as never;
// 合成入参：src 必须匹配 /photos\/(\d+)?\/(\d+)?/（脚本靠它算 num）
const src = 'https://cdn-msp.example.com/media/photos/300000/456789.jpg';
const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]); // 假 JPEG 头
const out = await new LegadoEngine().decodeImage(compiled.rule, { url: src, bytes }, ctx);
console.log('decodeImage →', out === null ? 'null（回退原图 = 用户看到错乱横条）' : `${out.length} 字节`);
