#!/usr/bin/env node
/**
 * `#651` **源库统一查询/改动入口** —— 人和 agent 都只走这一条。
 *
 * 解决的是用户原话：「我在用，我告诉你源名称，你却找不到源文件/源规则」。
 * 原因不是谁偷懒，而是旧实现把源分成两处存（`data/sources/book-482/*.json` +
 * `data/imported-sources.json`），同一个源可能只存在于没被翻到的那一处。
 * 现在只有一个库文件，**任何按名字找的动作都必须走这里**。
 *
 * ## 用法
 * ```
 * npx tsx scripts/src.mts find 木里聚合       # 按名字/域名/id 找（默认命令）
 * npx tsx scripts/src.mts show 木里聚合       # 打印完整 raw（源规则原文）
 * npx tsx scripts/src.mts show <id> --rule    # 只看规则字段
 * npx tsx scripts/src.mts list --off          # 列出被关掉的源
 * npx tsx scripts/src.mts stats               # 条数 / 引擎分布 / 回收站
 * npx tsx scripts/src.mts groups              # 分组分布（bookSourceGroup）
 * npx tsx scripts/src.mts export [路径]        # 导出 Legado JSON 数组（可直接导回上游）
 * npx tsx scripts/src.mts rm <id|名字>         # 进回收站（可 restore 回来）
 * npx tsx scripts/src.mts trash               # 看回收站
 * npx tsx scripts/src.mts restore <id>        # 从回收站恢复
 * npx tsx scripts/src.mts empty-trash         # 清空回收站（不可恢复）
 * ```
 *
 * ## 为什么写入类命令直接开库、import 却走 HTTP
 * · `rm` / `restore` / `empty-trash` 只是搬行，不涉及规则编译 ⇒ 直接开库最省事（服务没开也能用）；
 * · `import` 必须过引擎编译（判「是不是源」、算 id），那是 `hub.importSource` 的职责 ——
 *   在这里重写一份必然漂移 ⇒ 交给运行中的服务（`/api/sources`），服务没开就明确报错。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SourceDb } from '../packages/core/src/source-store/sqlite';
import { migrateLegacySources } from '../apps/server/src/source-migrate';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_FILE = process.env['YUEDU_SOURCE_DB'] ?? path.join(REPO_ROOT, 'data', 'yuedu.db');
const APP = process.env['YUEDU_APP'] ?? 'http://127.0.0.1:3000';

function openDb(): SourceDb {
  if (!fs.existsSync(DB_FILE)) {
    console.error(`源库不存在：${DB_FILE}\n先启动一次服务（start-server.bat）让它建库，或用 seed 文件导入。`);
    process.exit(2);
  }
  return SourceDb.open({ file: DB_FILE }).db;
}

const dim = (s: string): string => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string): string => `\x1b[1m${s}\x1b[0m`;
const warn = (s: string): string => `\x1b[33m${s}\x1b[0m`;

function flags(argv: string[]): { pos: string[]; opt: Map<string, string> } {
  const pos: string[] = [];
  const opt = new Map<string, string>();
  for (const a of argv) {
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      opt.set(k ?? '', v ?? 'true');
    } else pos.push(a);
  }
  return { pos, opt };
}

/** 一行摘要：id 可能很长（90 个下划线那种），截断但保留可复制的完整值在 show 里 */
function brief(r: { id: string; name?: string; identity: string; state: { enabled: boolean } }, i?: number): string {
  const no = i === undefined ? '' : String(i + 1).padStart(3) + '. ';
  const off = r.state.enabled ? '' : warn('（已关闭）');
  const id = r.id.length > 46 ? r.id.slice(0, 43) + '…' : r.id;
  return `${no}${bold(r.name ?? '(无名字)')}${off}\n     id       ${id}\n     身份     ${r.identity || dim('(无)')}`;
}

function cmdFind(q: string | undefined, opt: Map<string, string>): void {
  const db = openDb();
  if (!q) {
    console.error('用法：npx tsx scripts/src.mts find <名字或域名或 id>');
    process.exit(2);
  }
  const hits = db.find(q);
  if (!hits.length) {
    console.log(`没找到「${q}」。库里共 ${db.count()} 条源。`);
    console.log(dim('提示：名字是模糊匹配（不区分大小写）；也可以只给域名片段（如 shudugu）。'));
    process.exit(1);
  }
  console.log(`匹配 ${hits.length} 条（库内共 ${db.count()} 条）：\n`);
  hits.forEach((r, i) => {
    console.log(brief(r, i));
    if (opt.get('full') === 'true') console.log(dim('     —— 用 show 看完整规则：npx tsx scripts/src.mts show ' + r.id));
    console.log('');
  });
}

/** 规则字段清单（Legado `BookSource` 的规则块；`show --rule` 只打这些） */
const RULE_KEYS = [
  'ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent',
  'searchUrl', 'exploreUrl', 'jsLib', 'loginUrl', 'mainJs', 'header',
];

function cmdShow(q: string, opt: Map<string, string>): void {
  const db = openDb();
  const hit = db.find(q)[0];
  if (!hit) {
    console.error(`没找到「${q}」`);
    process.exit(1);
  }
  console.log(`${bold(hit.name ?? '(无名字)')}`);
  console.log(`id       ${hit.id}`);
  console.log(`身份     ${hit.identity || dim('(无)')}`);
  console.log(`引擎     ${hit.kind}   开关 ${JSON.stringify(hit.state)}`);
  console.log(`写入     ${new Date(hit.updatedAt || hit.addedAt).toISOString().replace('T', ' ').slice(0, 19)}`);
  console.log('');
  const raw = (hit.raw ?? {}) as Record<string, unknown>;
  const onlyRule = opt.get('rule') === 'true';
  if (onlyRule) {
    for (const k of RULE_KEYS) {
      const v = raw[k];
      if (v === undefined || v === '' || (typeof v === 'object' && v !== null && !Object.keys(v).length)) continue;
      console.log(`--- ${k} ---`);
      console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
      console.log('');
    }
    return;
  }
  console.log(JSON.stringify(raw, null, 1));
}

function cmdList(opt: Map<string, string>): void {
  const db = openDb();
  const rows = db.all();
  const off = opt.get('off') === 'true';
  const kind = opt.get('kind');
  const list = rows.filter((r) => (off ? !r.state.enabled : true) && (!kind || r.kind === kind));
  console.log(`${list.length} 条（库内共 ${rows.length} 条）${off ? '· 只列已关闭' : ''}${kind ? ' · 引擎=' + kind : ''}\n`);
  list.forEach((r, i) => console.log(brief(r, i) + '\n'));
}

function cmdStats(): void {
  const db = openDb();
  const rows = db.all();
  const byKind = new Map<string, number>();
  const byGroup = new Map<string, number>();
  let off = 0;
  let noIdentity = 0;
  for (const r of rows) {
    byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + 1);
    if (!r.state.enabled) off++;
    if (!r.identity) noIdentity++;
    const g = String((r.raw as Record<string, unknown>)?.['bookSourceGroup'] ?? '').trim();
    if (g) for (const one of g.split(/[,，]/)) byGroup.set(one.trim(), (byGroup.get(one.trim()) ?? 0) + 1);
  }
  console.log(`库文件   ${DB_FILE}`);
  console.log(`总条数   ${bold(String(rows.length))}    已关闭 ${off}    无身份字段 ${noIdentity}`);
  console.log(`回收站   ${db.trashList().length} 条`);
  console.log(`引擎     ${[...byKind].map(([k, n]) => `${k}=${n}`).join('  ') || '(空)'}`);
  if (byGroup.size) {
    const top = [...byGroup].sort((a, b) => b[1] - a[1]).slice(0, 12);
    console.log(`分组     ${top.map(([g, n]) => `${g}=${n}`).join('  ')}${byGroup.size > 12 ? ` …共 ${byGroup.size} 组` : ''}`);
  }
}

function cmdGroups(): void {
  const db = openDb();
  const map = new Map<string, string[]>();
  for (const r of db.all()) {
    const g = String((r.raw as Record<string, unknown>)?.['bookSourceGroup'] ?? '').trim() || '(未分组)';
    for (const one of g.split(/[,，]/)) {
      const k = one.trim();
      if (!k) continue;
      map.set(k, [...(map.get(k) ?? []), r.name ?? r.id]);
    }
  }
  for (const [g, list] of [...map].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`${String(list.length).padStart(4)}  ${bold(g)}`);
    console.log(`      ${list.slice(0, 6).join('、')}${list.length > 6 ? ` …+${list.length - 6}` : ''}`);
  }
}

function cmdExport(target: string | undefined): void {
  const db = openDb();
  const out = typeof target === 'string' ? path.resolve(target) : path.join(REPO_ROOT, 'data', 'export', `bookSource-${new Date().toISOString().slice(0, 10)}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const json = db.exportJson();
  fs.writeFileSync(out, json, 'utf8');
  const n = (JSON.parse(json) as unknown[]).length;
  console.log(`已导出 ${n} 条 → ${out}`);
}

async function cmdImport(file: string): Promise<void> {
  if (!fs.existsSync(file)) {
    console.error(`文件不存在：${file}`);
    process.exit(2);
  }
  const text = fs.readFileSync(file, 'utf8');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (e) {
    console.error('不是合法 JSON：', e instanceof Error ? e.message : e);
    process.exit(2);
  }
  const arr = Array.isArray(body) ? body : [body];
  const r = await fetch(`${APP}/api/sources`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(arr),
  }).catch((e: unknown) => {
    console.error(
      `连不上服务（${APP}）：${e instanceof Error ? e.message : e}\n` +
        `导入要过引擎编译（判「是不是源」、算 id），所以必须服务在跑 —— 先 start-server.bat。`,
    );
    process.exit(2);
  });
  const j = (await r.json()) as { imported?: number; failed?: number; results?: unknown[] };
  console.log(`导入完成：成功 ${j.imported ?? 0} · 失败 ${j.failed ?? 0}`);
  for (const one of (j.results ?? []).slice(0, 20) as Array<{ ok: boolean; name?: string; error?: string }>) {
    if (!one.ok) console.log(warn(`  ✗ ${one.name ?? ''} ${one.error ?? ''}`));
  }
}

function cmdRm(q: string): void {
  const db = openDb();
  const hits = db.find(q);
  if (!hits.length) {
    console.error(`没找到「${q}」`);
    process.exit(1);
  }
  if (hits.length > 1) {
    console.error(`匹配到 ${hits.length} 条，请用更精确的名字或直接给 id：`);
    hits.slice(0, 10).forEach((r) => console.error(`  ${r.id}  ${r.name ?? ''}`));
    process.exit(2);
  }
  const row = hits[0]!;
  db.moveToTrash(row);
  console.log(`已进回收站：${row.name ?? row.id}（id=${row.id}）\n恢复：npx tsx scripts/src.mts restore ${row.id}`);
}

function cmdTrash(): void {
  const db = openDb();
  const list = db.trashList();
  if (!list.length) {
    console.log('回收站是空的');
    return;
  }
  console.log(`${list.length} 条：\n`);
  for (const t of list) {
    console.log(`${bold(t.name ?? '(无名字)')}`);
    console.log(`     id ${t.id}`);
    console.log(dim(`     删除于 ${new Date(t.deletedAt || 0).toISOString().replace('T', ' ').slice(0, 19)}`));
    console.log('');
  }
}

function cmdRestore(ids: string[]): void {
  const db = openDb();
  let n = 0;
  for (const id of ids) {
    const t = db.trashGet(id) ?? db.trashList().find((x) => (x.name ?? '') === id);
    if (!t) {
      console.error(`回收站里没有：${id}`);
      continue;
    }
    db.upsert({ id: t.id, identity: t.identity, ...(t.name ? { name: t.name } : {}), kind: t.kind, raw: t.raw, addedAt: t.addedAt });
    db.dropTrash(t.id);
    n++;
    console.log(`已恢复：${t.name ?? t.id}`);
  }
  if (!n) process.exit(1);
}

const [cmdRaw, ...rest] = process.argv.slice(2);
const { pos, opt } = flags(rest);
const cmd = cmdRaw ?? 'find';

switch (cmd) {
  case 'find':
    cmdFind(pos[0], opt);
    break;
  case 'show':
    cmdShow(pos[0] ?? '', opt);
    break;
  case 'list':
    cmdList(opt);
    break;
  case 'stats':
    cmdStats();
    break;
  case 'groups':
    cmdGroups();
    break;
  case 'export':
    cmdExport(pos[0]);
    break;
  case 'import':
    if (!pos[0]) {
      console.error('用法：npx tsx scripts/src.mts import <文件.json>');
      process.exit(2);
    }
    await cmdImport(pos[0]);
    break;
  case 'rm':
    cmdRm(pos[0] ?? '');
    break;
  case 'trash':
    cmdTrash();
    break;
  case 'restore':
    cmdRestore(pos);
    break;
  case 'empty-trash': {
    const db = openDb();
    console.log(`已永久删除 ${db.purgeAll()} 条（不可恢复）`);
    break;
  }
  case 'migrate': {
    /**
     * 把旧的两处（`data/sources/book-NNN/*.json` + `data/imported-sources.json`）搬进库。
     * 幂等：表非空直接跳过。搬完旧位置就可以删（本仓 `#651` 已删）。
     */
    const db = openDb();
    /**
     * 只扫**真实旧数据**（`data/sources/book-*`）。`tests/fixtures` 已整体删除，
     * 所以不存在「把测试夹具当用户源搬进库」的风险（`#560` 那个坑）。
     */
    const legacyRoot = path.join(REPO_ROOT, 'data', 'sources');
    const legacyDirs: string[] = [];
    try {
      for (const name of fs.readdirSync(legacyRoot)) {
        if (/^book(-\d+)?$/.test(name) && fs.statSync(path.join(legacyRoot, name)).isDirectory()) {
          legacyDirs.push(path.join(legacyRoot, name));
        }
      }
    } catch {
      /* 没有 data/sources（正常：已迁完并删除） */
    }
    const overlayFile = path.join(REPO_ROOT, 'data', 'imported-sources.json');
    const res = migrateLegacySources({
      db,
      dirs: legacyDirs,
      ...(fs.existsSync(overlayFile) ? { overlayFile } : {}),
      log: (m) => console.log(`  ${m}`),
    });
    console.log(
      res.skipped
        ? '源库已有数据，未迁移。'
        : `迁移结束：文件源 ${res.files} · 覆盖层 ${res.overlay} · 合并重复 ${res.merged} · 回收站 ${res.trash} ⇒ 库内 ${db.count()} 条`,
    );
    break;
  }
  default:
    console.error(
      `未知命令：${cmd}\n可用：find / show / list / stats / groups / export / import / rm / trash / restore / empty-trash`,
    );
    process.exit(2);
}
