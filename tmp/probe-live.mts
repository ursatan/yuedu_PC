/**
 * 接口鉴权活体实验：用引擎算出的 url + headers 真发一次请求，验证「空值头被丢弃」
 * 是否就是签名校验失败的原因。
 *
 * 用法：pnpm exec tsx tmp/probe-live.mts <源文件名关键字>
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LegadoEngine } from '../packages/engine-legado/src/engine';
import { compileBookSource } from '../packages/engine-legado/src/model/book-source';
import { createTraceSink, createVariableStore, createMemoryKeyValueStore } from '../packages/core/src/index';

const dir = 'data/sources/book-482';
const want = process.argv[2] ?? 'zonghengxiaoshuo';
const file = readdirSync(dir).find((f) => f.includes(want));
if (!file) throw new Error(`找不到源：${want}`);
const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>;

const cap: Array<{ url: string; headers: Record<string, string> }> = [];
const ctx = {
  reqId: 'live',
  sourceId: String(raw['bookSourceUrl'] ?? ''),
  signal: new AbortController().signal,
  http: {
    async request(url: string, opts?: { headers?: Record<string, string> }) {
      cap.push({ url, headers: { ...(opts?.headers ?? {}) } });
      return { status: 200, headers: {}, body: '{"data":{"books":[]}}', url };
    },
  },
  sandbox: { async eval() { return ''; } },
  trace: createTraceSink(),
  variables: createVariableStore(),
  storage: createMemoryKeyValueStore(),
} as never;

const compiled = compileBookSource(raw);
if (!compiled.ok || !compiled.rule) throw new Error('compile 失败');
await new LegadoEngine().search(compiled.rule, { action: 'search', keyword: '剑' }, ctx);

const req = cap[0];
if (!req) throw new Error('引擎没有发出请求');
console.log('URL：', req.url);
console.log('引擎发出的头：', JSON.stringify(req.headers, null, 1));

/** 直接发真实请求（走引擎算出的 url/headers） */
async function hit(tag: string, headers: Record<string, string>): Promise<void> {
  try {
    const r = await fetch(req.url, { headers, signal: AbortSignal.timeout(20000) });
    const body = await r.text();
    console.log(`\n[${tag}] status=${r.status} len=${body.length}`);
    console.log('  body:', body.slice(0, 260).replace(/\s+/g, ' '));
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    console.log(`\n[${tag}] 抛错：${err.message}${err.cause ? ` | cause=${err.cause.code ?? err.cause.message}` : ''}`);
  }
}

// A：引擎当前的头（空值头已被 cleanHeaders 丢弃）
await hit('A 现状（丢空值头）', req.headers);
// B：把源规则里值为空串的头补回来（Legado 原样发送）
const extra: Record<string, string> = { AUTHORIZATION: '', reg: '', 'qm-params': '' };
await hit('B 补回空值头', { ...req.headers, ...extra });
