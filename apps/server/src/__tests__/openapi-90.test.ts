/**
 * R90 `P2-2`：`docs/ref/openapi.json` 与路由 golden 的**语义对账**。
 *
 * 为什么不能只靠 `gen-openapi.mjs --check`：`--check` 只保证「文件与脚本输出一致」——
 * 脚本若被改坏（比如把 HEAD 也生成、或漏掉某个 method），`--check` 会照样绿。
 * 这里从 golden **独立**推一遍期望集合并与生成物对拍（三组：操作集合 / 路径集合 / path 参数）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '..', '..', '..', '..');
const GOLDEN = path.join(ROOT, 'apps', 'server', 'src', '__fixtures__', 'routes.golden.txt');
const OPENAPI = path.join(ROOT, 'docs', 'ref', 'openapi.json');

/** golden → 期望的 `method path`（`HEAD` 与注释行排除、`:id` 归一成 `{id}`） */
function expectedOps(): Set<string> {
  const out = new Set<string>();
  for (const raw of fs.readFileSync(GOLDEN, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Z]+)\s+(\/\S*)$/.exec(line);
    const method = m?.[1] ?? '';
    const p = m?.[2] ?? '';
    if (!method || !p || method === 'HEAD') continue;
    out.add(`${method.toLowerCase()} ${p.replace(/:[A-Za-z0-9_]+/g, (s) => `{${s.slice(1)}}`)}`);
  }
  return out;
}

test('#R90 openapi.json 的操作集合 = golden（去 HEAD）', () => {
  const doc = JSON.parse(fs.readFileSync(OPENAPI, 'utf8')) as {
    openapi: string;
    paths: Record<string, Record<string, unknown>>;
  };
  assert.match(doc.openapi, /^3\.1\./, '必须是 OpenAPI 3.1');

  const actual = new Set<string>();
  for (const [p, item] of Object.entries(doc.paths)) {
    for (const method of Object.keys(item)) {
      if (method === 'parameters' || method === 'summary') continue;
      actual.add(`${method} ${p}`);
    }
  }
  const want = expectedOps();
  const missing = [...want].filter((k) => !actual.has(k));
  const extra = [...actual].filter((k) => !want.has(k));
  assert.deepEqual(missing, [], `生成物缺 ${missing.length} 个操作`);
  assert.deepEqual(extra, [], `生成物多 ${extra.length} 个操作`);
  assert.equal(actual.size, want.size);
});

test('#R90 每个 `{param}` 都登记成 path 参数，且不带 `:name` 残留', () => {
  const doc = JSON.parse(fs.readFileSync(OPENAPI, 'utf8')) as {
    paths: Record<string, Record<string, { parameters?: Array<{ name: string; in: string; required: boolean }> }>>;
  };
  let checked = 0;
  for (const [p, item] of Object.entries(doc.paths)) {
    assert.equal(p.includes(':'), false, `路径里不许残留冒号占位：${p}`);
    const names = [...p.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    for (const [method, op] of Object.entries(item)) {
      if (method === 'parameters' || method === 'summary') continue;
      const declared = (op.parameters ?? []).map((x) => x.name).sort();
      assert.deepEqual(declared, [...names].sort(), `${method} ${p} 的 path 参数必须与路径占位一一对应`);
      for (const x of op.parameters ?? []) {
        assert.equal(x.in, 'path');
        assert.equal(x.required, true);
      }
      checked += 1;
    }
  }
  assert.ok(checked > 200, `应覆盖 200+ 个操作，实际 ${checked}`);
});
