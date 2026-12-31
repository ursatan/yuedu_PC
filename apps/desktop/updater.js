'use strict';
/**
 * R48（B3）：桌面端**升级 MVP**（零依赖）。设计与边界见 `docs/ref/R48-release-trust-review.md`。
 *
 * 链路：`releases/latest`（或 `YUEDU_UPDATE_MANIFEST` 指向的清单）→ 版本比较 → 下载 zip
 * → **sha256 校验**（不匹配即删临时文件，绝不触碰安装目录）→ 生成 PowerShell 换名脚本
 * → 主进程退出后由脚本「备份旧目录 → 解压 → 失败回滚 → 启动新版」。
 *
 * 三条硬纪律（都由单测锁）：
 *  ① **未校验通过不落盘**：只有 `.part` 变成 `.zip` 这一步之前校验失败就删；
 *  ② **旧版必须还能起**：脚本先把整个安装目录改名成 `.bak-*`，解压失败再改回来；
 *  ③ **可完全关闭**：`YUEDU_UPDATER=0|false|off|no` ⇒ `updaterEnabled()` 为 false（菜单项都不出现）。
 *
 * 为什么放在 `apps/desktop`（CommonJS）：它被 `main.js` `require`，且要进 `build.files`；
 * `packaging-files.test.mjs` 会锁「被 require 的本地文件必须在打包清单里」。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');

/** 默认清单：GitHub 最新 Release（私有镜像可用 `YUEDU_UPDATE_MANIFEST` 覆盖） */
const DEFAULT_MANIFEST_URL = 'https://api.github.com/repos/ursatan/yuedu_PC/releases/latest';
/** 下载体积上限兜底（清单没给 size 时）：1 GB，防止被喂无限流 */
const MAX_BYTES_FALLBACK = 1024 * 1024 * 1024;

/** 关闭开关：与 `YUEDU_*` 家族同语义（空/未设 = 开） */
function updaterEnabled(env) {
  const v = String((env || process.env).YUEDU_UPDATER ?? '').trim().toLowerCase();
  if (!v) return true;
  return !['0', 'false', 'off', 'no'].includes(v);
}

function manifestUrl(env) {
  const custom = String((env || process.env).YUEDU_UPDATE_MANIFEST ?? '').trim();
  return custom || DEFAULT_MANIFEST_URL;
}

function isSha256(s) {
  return /^[0-9a-f]{64}$/i.test(String(s || ''));
}

/** `<64hex>  <名字>`（兼容 `sha256sum -b` 的 ` *` 前缀）；坏行忽略而不是整校失败 */
function parseChecksums(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (m) map.set(m[2].trim(), m[1].toLowerCase());
  }
  return map;
}

/**
 * 版本比较：`1.0.<YYMMDD><两位序号>` 按**数字段**比（不是 semver —— 别为它引依赖）。
 * 返回 1 / 0 / -1。
 */
function compareVersions(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split(/[.\-+]/).map((x) => Number(String(x).replace(/\D/g, '')) || 0);
  const pb = String(b || '').replace(/^v/i, '').split(/[.\-+]/).map((x) => Number(String(x).replace(/\D/g, '')) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function isNewer(remote, current) {
  if (!String(current || '').trim()) return true; // 不知道当前版本时按「有新版」处理
  return compareVersions(remote, current) > 0;
}

/**
 * 把两种清单形态统一成 `{ version, assets[] }`：
 *  ① 我们自己的 `update.json`（`assets[].sha256` 自带）；
 *  ② GitHub Release API 的 JSON（没有 sha256）⇒ 必须用**同一次发布**的 `SHA256SUMS.txt` 补。
 * 任何一条缺 sha256 的资产都**跳过**（宁可不更新，也不装未经校验的包）。
 */
function normalizeManifest(raw, checksums) {
  if (!raw || typeof raw !== 'object') throw new Error('MANIFEST_INVALID');
  const version = String(raw.version ?? raw.tag_name ?? '').replace(/^v/i, '').trim();
  if (!/^\d+(\.\d+)*$/.test(version)) throw new Error('MANIFEST_VERSION_INVALID');
  const list = Array.isArray(raw.assets) ? raw.assets : [];
  const assets = [];
  for (const a of list) {
    const name = String((a && a.name) || '');
    if (!/\.zip$/i.test(name)) continue;
    const url = String((a && (a.url || a.browser_download_url)) || '');
    if (!/^https?:\/\//i.test(url)) continue;
    const sha = String((a && a.sha256) || (checksums && checksums.get(name)) || '').toLowerCase();
    if (!isSha256(sha)) continue;
    assets.push({ name, size: Number(a && a.size) || 0, sha256: sha, url, platform: 'win32' });
  }
  if (!assets.length) throw new Error('MANIFEST_NO_ASSET');
  return { version, publishedAt: String(raw.publishedAt ?? raw.published_at ?? ''), assets };
}

/** 当前只发布 win 绿色 zip；清单里带 `platform` 时优先它，否则按文件名认 `win` */
function pickAsset(manifest) {
  const assets = (manifest && manifest.assets) || [];
  return assets.find((a) => a.platform === 'win32') || assets.find((a) => /win/i.test(a.name)) || null;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

function safeUnlink(file) {
  try { fs.rmSync(file, { force: true }); } catch { /* 清理失败不影响判定 */ }
}

/** GET 文本/JSON（跟随 ≤3 次重定向；只允许 http(s)） */
function requestText(url, opts) {
  const o = opts || {};
  const timeoutMs = Number(o.timeoutMs) || 20_000;
  const maxBytes = Number(o.maxBytes) || 8 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const hop = (target, left) => {
      let u;
      try { u = new URL(target); } catch { return reject(new Error('BAD_URL')); }
      if (!/^https?:$/.test(u.protocol)) return reject(new Error('BAD_PROTOCOL'));
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.get(
        u,
        { headers: { 'User-Agent': o.userAgent || 'yuedu-updater', Accept: o.accept || '*/*' }, timeout: timeoutMs },
        (res) => {
          const status = Number(res.statusCode) || 0;
          if (status >= 300 && status < 400 && res.headers.location && left > 0) {
            res.resume();
            return hop(new URL(String(res.headers.location), u).toString(), left - 1);
          }
          if (status !== 200) {
            res.resume();
            return reject(new Error(`HTTP ${status}`));
          }
          let size = 0;
          const chunks = [];
          res.on('data', (c) => {
            size += c.length;
            if (size > maxBytes) {
              req.destroy(new Error('BODY_TOO_LARGE'));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          res.on('error', reject);
        },
      );
      req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
      req.on('error', reject);
    };
    hop(url, 3);
  });
}

async function fetchJson(url, opts) {
  return JSON.parse(await requestText(url, { ...(opts || {}), accept: 'application/vnd.github+json' }));
}

function fetchText(url, opts) {
  return requestText(url, opts);
}

/** 流式下载到 `dest`（先写 `.part` 由调用方命名；失败即销毁流） */
function downloadToFile(url, dest, opts) {
  const o = opts || {};
  const timeoutMs = Number(o.timeoutMs) || 120_000;
  const maxBytes = Number(o.maxBytes) || MAX_BYTES_FALLBACK;
  return new Promise((resolve, reject) => {
    const hop = (target, left) => {
      let u;
      try { u = new URL(target); } catch { return reject(new Error('BAD_URL')); }
      if (!/^https?:$/.test(u.protocol)) return reject(new Error('BAD_PROTOCOL'));
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.get(
        u,
        { headers: { 'User-Agent': o.userAgent || 'yuedu-updater', Accept: 'application/octet-stream' }, timeout: timeoutMs },
        (res) => {
          const status = Number(res.statusCode) || 0;
          if (status >= 300 && status < 400 && res.headers.location && left > 0) {
            res.resume();
            return hop(new URL(String(res.headers.location), u).toString(), left - 1);
          }
          if (status !== 200) {
            res.resume();
            return reject(new Error(`HTTP ${status}`));
          }
          const declared = Number(res.headers['content-length']) || 0;
          if (declared && declared > maxBytes) {
            res.resume();
            return reject(new Error('BODY_TOO_LARGE'));
          }
          let size = 0;
          const out = fs.createWriteStream(dest);
          let done = false;
          const fail = (e) => {
            if (done) return;
            done = true;
            out.destroy();
            safeUnlink(dest);
            reject(e);
          };
          res.on('data', (c) => {
            size += c.length;
            if (size > maxBytes) {
              req.destroy();
              fail(new Error('BODY_TOO_LARGE'));
            }
          });
          res.on('error', fail);
          out.on('error', fail);
          out.on('finish', () => {
            if (done) return;
            done = true;
            resolve({ bytes: size });
          });
          res.pipe(out);
        },
      );
      req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
      req.on('error', reject);
    };
    hop(url, 3);
  });
}

/**
 * 取清单：GitHub API 的 JSON 不带 sha256 ⇒ 自动去同一 Release 里找 `SHA256SUMS.txt`。
 * 找不到校验和 ⇒ 抛 `MANIFEST_NO_CHECKSUM`（不装未经校验的包）。
 */
async function loadManifest(opts) {
  const o = opts || {};
  const getJson = o.fetchJson || fetchJson;
  const getText = o.fetchText || fetchText;
  const raw = await getJson(o.manifestUrl || DEFAULT_MANIFEST_URL);
  const list = Array.isArray(raw && raw.assets) ? raw.assets : [];
  const needSums = list.some((a) => !isSha256(a && a.sha256));
  let checksums = null;
  if (needSums) {
    const sumsAsset = list.find((a) => /^SHA256SUMS\.txt$/i.test(String((a && a.name) || '')));
    if (!sumsAsset) throw new Error('MANIFEST_NO_CHECKSUM');
    const sumsUrl = String(sumsAsset.url || sumsAsset.browser_download_url || '');
    if (!/^https?:\/\//i.test(sumsUrl)) throw new Error('MANIFEST_NO_CHECKSUM');
    checksums = parseChecksums(await getText(sumsUrl, { maxBytes: 1024 * 1024 }));
  }
  return normalizeManifest(raw, checksums);
}

/**
 * 下载 + 校验 + 落盘。**失败时不留下任何 `.zip`**（只可能留 `.part` 的残片，且已被删）。
 *
 * @returns {{ok:boolean, reason?:string, file?:string, version?:string, asset?:object, expected?:string, actual?:string, error?:string, reused?:boolean}}
 */
async function stageUpdate(opt) {
  const o = opt || {};
  const destDir = String(o.destDir || '');
  if (!destDir) throw new Error('NO_DEST_DIR');
  const checksums = o.checksumsText ? parseChecksums(o.checksumsText) : null;
  const manifest = o.manifest && o.manifest.assets ? o.manifest : normalizeManifest(o.rawManifest, checksums);
  if (o.currentVersion && !isNewer(manifest.version, o.currentVersion)) {
    return { ok: false, reason: 'UP_TO_DATE', version: manifest.version };
  }
  const asset = pickAsset(manifest);
  if (!asset) return { ok: false, reason: 'NO_ASSET_FOR_PLATFORM', version: manifest.version };

  fs.mkdirSync(destDir, { recursive: true });
  const target = path.join(destDir, asset.name);
  if (fs.existsSync(target) && (await sha256File(target)) === asset.sha256) {
    return { ok: true, file: target, asset, version: manifest.version, reused: true };
  }
  const part = `${target}.part`;
  const download = o.download || downloadToFile;
  try {
    await download(asset.url, part, { maxBytes: (asset.size ? asset.size + 1024 * 1024 : MAX_BYTES_FALLBACK) });
  } catch (e) {
    safeUnlink(part);
    return { ok: false, reason: 'DOWNLOAD_FAILED', error: String((e && e.message) || e), version: manifest.version };
  }
  const actual = await sha256File(part);
  if (actual !== asset.sha256) {
    // ★ 判据 2：坏包**不落盘**（`.zip` 不产生），旧版完全不受影响
    safeUnlink(part);
    return { ok: false, reason: 'SHA256_MISMATCH', expected: asset.sha256, actual, version: manifest.version };
  }
  try {
    safeUnlink(target);
    fs.renameSync(part, target);
  } catch (e) {
    safeUnlink(part);
    return { ok: false, reason: 'STAGE_FAILED', error: String((e && e.message) || e), version: manifest.version };
  }
  return { ok: true, file: target, asset, version: manifest.version };
}

/** 安装目录可写探针（装在 Program Files 下会失败 ⇒ 提示手动下载，不动文件） */
function writableDir(dir) {
  const probe = path.join(String(dir || ''), `.yuedu-write-probe-${process.pid}`);
  try {
    fs.writeFileSync(probe, '1', 'utf8');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * 生成换名脚本（PowerShell）。**不在主进程里做替换**：exe 正在运行时改不了自己的目录，
 * 且主进程随后就 `app.quit()`，必须由独立进程在退出后接手。
 *
 * 步骤：等 pid 退出（默认 120s，超时放弃且不动文件）→ 整目录改名 `.bak-<stamp>`
 * → 解压到 `.new-<stamp>` → 找到 exe 所在目录改名成安装目录 → 启动新版
 * → 清理更早的 `.bak-*`（只留本次这一份）；任一步失败 ⇒ 删半成品 + `.bak` 改回来。
 */
function buildApplyScript(opt) {
  const o = opt || {};
  const target = String(o.target || '');
  const zipPath = String(o.zipPath || '');
  const exeName = String(o.exeName || 'YueDu.exe');
  const pid = Number(o.pid) || 0;
  const waitSeconds = Number(o.waitSeconds) || 120;
  if (!target || !zipPath) throw new Error('NO_TARGET_OR_ZIP');
  const q = (s) => String(s).replace(/'/g, "''");
  return `# yuedu apply-update（R48）—— 由 yuedu updater 生成，成功后自动删除
$ErrorActionPreference = 'Stop'
$Target = '${q(target)}'
$Zip = '${q(zipPath)}'
$ExeName = '${q(exeName)}'
$PidToWait = ${pid}
$Deadline = (Get-Date).AddSeconds(${waitSeconds})
while ((Get-Date) -lt $Deadline) {
  if (-not (Get-Process -Id $PidToWait -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 500
}
if (Get-Process -Id $PidToWait -ErrorAction SilentlyContinue) { exit 3 }   # 3 = 等不到退出，未动任何文件
$Stamp = Get-Date -Format 'yyyyMMddHHmmss'
$Bak = "$Target.bak-$Stamp"
$Stage = "$Target.new-$Stamp"
try {
  if (Test-Path -LiteralPath $Target) { Move-Item -LiteralPath $Target -Destination $Bak -ErrorAction Stop }
  Expand-Archive -LiteralPath $Zip -DestinationPath $Stage -Force -ErrorAction Stop
  $hit = Get-ChildItem -LiteralPath $Stage -Recurse -Filter $ExeName | Select-Object -First 1
  if (-not $hit) { throw 'exe-not-found' }
  if ($hit.DirectoryName -ne $Stage) { Move-Item -LiteralPath $hit.DirectoryName -Destination $Target -ErrorAction Stop }
  else { Move-Item -LiteralPath $Stage -Destination $Target -ErrorAction Stop }
  Start-Process -FilePath (Join-Path $Target $ExeName)
  # 只留本次这一份备份（更早的删掉，避免磁盘翻倍）
  $parent = Split-Path -Parent $Target
  $leaf = Split-Path -Leaf $Target
  Get-ChildItem -LiteralPath $parent -Filter "$leaf.bak-*" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -Skip 1 |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  exit 0
} catch {
  # ★ 判据 2：失败必须把旧版改回来（否则用户手里没有可运行的程序）
  if (Test-Path -LiteralPath $Target) { Remove-Item -LiteralPath $Target -Recurse -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $Bak) { Move-Item -LiteralPath $Bak -Destination $Target -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $Stage) { Remove-Item -LiteralPath $Stage -Recurse -Force -ErrorAction SilentlyContinue }
  exit 4
}
`;
}

function writeApplyScript(file, opt) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buildApplyScript(opt), 'utf8');
  return file;
}

module.exports = {
  DEFAULT_MANIFEST_URL,
  updaterEnabled,
  manifestUrl,
  isSha256,
  parseChecksums,
  compareVersions,
  isNewer,
  normalizeManifest,
  pickAsset,
  sha256File,
  fetchJson,
  fetchText,
  downloadToFile,
  loadManifest,
  stageUpdate,
  writableDir,
  buildApplyScript,
  writeApplyScript,
};
