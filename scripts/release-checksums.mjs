#!/usr/bin/env node
/**
 * R48（B3）：发布附件的**校验和与更新清单**生成器（零依赖）。
 *
 * 为什么要有它：发版只出 win 绿色 zip，但 Release 上**没有任何一等校验和** ——
 * 用户拿到半包/被网盘缓存的旧包时无从判断，桌面端的「检查更新」也没有可信清单可比。
 * 这里一次生成两份、**同一份哈希**：
 *
 *   · `SHA256SUMS.txt` —— 标准 `<sha256>  <文件名>`（用户可 `sha256sum -c` / PowerShel 自校）；
 *   · `update.json`    —— 机器可读清单（桌面端只读它，不解析文本格式，避免两处解析漂移）。
 *
 * 用法：
 *   node scripts/release-checksums.mjs --dir apps/desktop/release-ci --version 1.0.26122001 \
 *        [--base-url https://github.com/ursatan/yuedu_PC/releases/download/v1.0.26122001]
 *   node scripts/release-checksums.mjs --check apps/desktop/release-ci   # 发布前自校
 *
 * 退出码：0 成功/自校一致；1 参数错误或自校不一致；2 目录里没有可发布的附件。
 *
 * ⚠️ 只收 `.zip`：当前发布形态是「绿色 zip」（`apps/desktop/tests/packaging-files.test.mjs` 锁死）。
 *    将来若出别的前缀，改 `ASSET_RE` 一处即可，别在 workflow 里散着拼。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** 可发布附件：win 绿色 zip（大小写不敏感，兼容 electron-builder 的产物命名） */
const ASSET_RE = /\.zip$/i;
const SUMS_FILE = 'SHA256SUMS.txt';
const MANIFEST_FILE = 'update.json';

/** `--k v` / `--k=v` 都认 */
function parseArgs(argv) {
  const out = { dir: '', outDir: '', version: '', baseUrl: '', check: '', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { out.json = true; continue; }
    if (a.startsWith('--check')) { out.check = a.includes('=') ? a.split('=').slice(1).join('=') : argv[++i] || ''; continue; }
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const val = a.includes('=') ? a.split('=').slice(1).join('=') : argv[++i];
    if (key === 'dir') out.dir = val;
    else if (key === 'out') out.outDir = val;
    else if (key === 'version') out.version = val;
    else if (key === 'base-url') out.baseUrl = val;
  }
  return out;
}

function fail(msg, code = 1) {
  console.error(`[release-checksums] ${msg}`);
  process.exit(code);
}

/** 流式计算（附件 ~200MB，不整文件读内存） */
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

function listAssets(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => ASSET_RE.test(f))
    .sort()
    .map((name) => {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      return { name, size: st.size, full };
    });
}

/** 版本号只随清单原样带出（比较逻辑在桌面端 `updater.js` 一处，别在这里再写一份） */
function joinUrl(base, name) {
  if (!base) return name;
  return `${String(base).replace(/\/+$/, '')}/${encodeURIComponent(name)}`;
}

async function generate(opt) {
  const dir = path.resolve(opt.dir);
  if (!fs.existsSync(dir)) fail(`目录不存在：${dir}`);
  if (!opt.version) fail('缺 --version（update.json 的版本号必须与 tag / package.json 一致）');
  const assets = listAssets(dir);
  if (!assets.length) fail(`目录里没有 .zip 附件：${dir}`, 2);

  const rows = [];
  for (const a of assets) rows.push({ ...a, sha256: await sha256File(a.full) });

  const sums = rows.map((r) => `${r.sha256}  ${r.name}`).join('\n') + '\n';
  const manifest = {
    version: String(opt.version),
    publishedAt: new Date().toISOString(),
    assets: rows.map((r) => ({
      name: r.name,
      size: r.size,
      sha256: r.sha256,
      url: joinUrl(opt.baseUrl, r.name),
      platform: 'win32',
    })),
  };

  const outDir = path.resolve(opt.outDir || dir);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, SUMS_FILE), sums, 'utf8');
  fs.writeFileSync(path.join(outDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  if (opt.json) {
    process.stdout.write(JSON.stringify({ ok: true, dir, outDir, files: rows.map(({ name, size, sha256 }) => ({ name, size, sha256 })), version: manifest.version }, null, 2) + '\n');
  } else {
    console.log(`[release-checksums] 已生成 ${rows.length} 条：${SUMS_FILE} / ${MANIFEST_FILE}（${outDir}）`);
    for (const r of rows) console.log(`  ${r.sha256.slice(0, 16)}…  ${String(r.size).padStart(10)}  ${r.name}`);
  }
}

/** 自校：清单 ↔ 校验和 ↔ 磁盘文件三方逐条比对（发布前门禁） */
async function check(dirArg, json) {
  const dir = path.resolve(dirArg);
  const sumsPath = path.join(dir, SUMS_FILE);
  const manPath = path.join(dir, MANIFEST_FILE);
  if (!fs.existsSync(sumsPath)) fail(`缺 ${SUMS_FILE}：${dir}`);
  if (!fs.existsSync(manPath)) fail(`缺 ${MANIFEST_FILE}：${dir}`);

  const sums = new Map();
  for (const line of fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s{2}(.+)$/.exec(line.trim());
    if (m) sums.set(m[2], m[1]);
  }
  const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
  const problems = [];

  if (!/^\d+(\.\d+)*$/.test(String(man.version ?? ''))) problems.push(`update.json 的 version 不合法：${man.version}`);
  if (!Array.isArray(man.assets) || !man.assets.length) problems.push('update.json 没有 assets');
  for (const a of man.assets ?? []) {
    const name = String(a?.name ?? '');
    const full = path.join(dir, name);
    if (!name || !fs.existsSync(full)) { problems.push(`清单里的附件不存在：${name}`); continue; }
    const size = fs.statSync(full).size;
    if (Number(a.size) !== size) problems.push(`${name} 大小不一致：清单 ${a.size} / 磁盘 ${size}`);
    const sha = await sha256File(full);
    if (String(a.sha256) !== sha) problems.push(`${name} sha256 不一致：清单 ${a.sha256} / 磁盘 ${sha}`);
    if (sums.get(name) !== String(a.sha256)) problems.push(`${name} 两份清单 sha 不一致（${SUMS_FILE} vs ${MANIFEST_FILE}）`);
    if (!/^https?:\/\//i.test(String(a.url ?? '')) && String(a.url ?? '') !== name) problems.push(`${name} 的 url 不是 http(s)：${a.url}`);
  }
  for (const name of sums.keys()) {
    if (!(man.assets ?? []).some((a) => String(a?.name) === name)) problems.push(`${SUMS_FILE} 里的 ${name} 不在 update.json`);
  }

  if (json) process.stdout.write(JSON.stringify({ ok: problems.length === 0, dir, assets: (man.assets ?? []).length, problems }, null, 2) + '\n');
  else if (problems.length) {
    console.error(`[release-checksums] 自校失败 ${problems.length} 处：`);
    for (const p of problems) console.error(`  · ${p}`);
  } else {
    console.log(`[release-checksums] 自校通过：${(man.assets ?? []).length} 个附件，清单/校验和/磁盘三方一致`);
  }
  process.exit(problems.length ? 1 : 0);
}

const opt = parseArgs(process.argv.slice(2));
if (opt.check) await check(opt.check, opt.json);
else {
  if (!opt.dir) fail('用法：node scripts/release-checksums.mjs --dir <附件目录> --version <版本> [--base-url <前缀>] | --check <附件目录>');
  await generate(opt);
}
