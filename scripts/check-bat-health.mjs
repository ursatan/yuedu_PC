/**
 * **.bat 文件健康检查**（2026-12-09 事故后加）。
 *
 * 事故：`start-server.bat` 被一次脚本化编辑写成了 **UTF-8 + LF**，里面还混进一行中文 `rem`。
 * `cmd.exe` 按 ANSI(GBK) 读 `.bat`，遇到多字节中文会**打乱行解析**，于是用户看到：
 *
 * ```
 * 'closing' is not recognized as an internal or external command
 * 'and' is not recognized ...
 * ```
 *
 * 这个文件顶部本来就写着「keep this file pure ASCII」，但没有任何检查去兜它 ⇒ 加了本文具。
 *
 * 规则（两条都硬性）：
 *  ① 只能有 ASCII 字节（注释也一样：`rem` 后面的中文同样会炸）；
 *  ② 必须 CRLF 行尾（纯 LF 在 cmd 里对 `goto`/区块解析不稳）。
 *
 * 退出码：有违规 ⇒ 1（可直接挂进发布/CI 门禁）。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

/** 找出仓库里所有 .bat / .cmd（跳过 node_modules、构建产物、release 目录） */
function findBats(dir, out = [], depth = 0) {
  if (depth > 4) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const name = e.name;
    if (name === 'node_modules' || name === '.git' || name.startsWith('release-')) continue;
    const full = path.join(dir, name);
    if (e.isDirectory()) {
      findBats(full, out, depth + 1);
      continue;
    }
    if (/\.(bat|cmd)$/i.test(name)) out.push(full);
  }
  return out;
}

const files = findBats(ROOT);
const problems = [];

for (const f of files) {
  const buf = fs.readFileSync(f);
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  // ① 非 ASCII
  const bad = [];
  buf.toString('latin1').split('\n').forEach((line, i) => {
    if (/[^\x00-\x7F]/.test(line)) bad.push(i + 1);
  });
  if (bad.length) {
    problems.push(`${rel}: 含非 ASCII 字符（行 ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}）—— cmd 按 GBK 解析会错行，注释里的中文也不行`);
  }
  // ② 行尾
  const crlf = (buf.toString('latin1').match(/\r\n/g) ?? []).length;
  const lf = (buf.toString('latin1').match(/\n/g) ?? []).length;
  if (lf > 0 && crlf < lf) {
    problems.push(`${rel}: 存在纯 LF 行尾（CRLF ${crlf} / LF ${lf}）—— .bat 必须用 CRLF`);
  }
}

if (problems.length) {
  console.error('[bat-check] 发现 %d 个问题：', problems.length);
  for (const p of problems) console.error('  ✗ ' + p);
  process.exit(1);
}
console.log(`[bat-check] ✅ ${files.length} 个 .bat/.cmd 全部 ASCII + CRLF`);
