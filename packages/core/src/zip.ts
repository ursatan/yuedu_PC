/**
 * `#891` B3：最小可用的 ZIP 读取器（只读、同步、不引依赖）
 *
 * ## 为什么自己写
 * 本地包（TVBox 的「本地包」通常是一个 zip）要解压。仓库里没有解压能力，
 * 而引 `@fastify/multipart` / `adm-zip` / `yauzl` 都为这一个用途加依赖。
 * zip 的**读取**只需要三样东西：中央目录（Central Directory）、本地文件头、`zlib.inflateRawSync`。
 *
 * ## 明确不做的
 * - **Zip64**（>4GB 或 >65535 条目）：本地包不会有，遇到直接报错而不是猜；
 * - **加密条目**（flag bit0）：报错；
 * - **符号链接**（Unix mode 最高位 `S_IFLNK`）：**拒绝**——一个 zip 里的软链可以指向包外，
 *   是典型的穿越手法；
 * - 分卷、多磁盘：不支持。
 *
 * ## 安全边界
 * 解压路径必须过 `safeEntryPath()`：拒绝绝对路径、盘符、`..`、以及任何规范化后仍跳出根目录的条目。
 * 这一层不信任 zip 里的任何字节 —— 它是用户从网上随便下的文件。
 */

import { inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** zip 内的原始路径（已把 `\` 归一成 `/`） */
  name: string;
  /** 解压后的内容（目录条目不会出现在结果里） */
  data: Buffer;
}

export interface ZipReadResult {
  ok: boolean;
  entries: ZipEntry[];
  /** 失败原因（给人看的一句话） */
  reason?: string;
  /** 被跳过的条目（目录、符号链接等），便于诊断 */
  skipped: string[];
}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/** 单个 zip 解压后总大小的上限（本地包几 MB，给足余量但不至于把内存打爆） */
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_ENTRIES = 5000;

/** 从尾部找 EOCD（注释最长 65535，所以最多回看 65557 字节） */
function findEocd(buf: Buffer): number {
  const min = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

/**
 * 条目路径净化：返回 `undefined` = 不安全，必须拒绝。
 *
 * 拒绝的情况：空、绝对路径（`/x`、`\\server\share`）、带盘符（`C:`）、含 `..` 段、
 * 含 NUL 或控制字符（某些解压器会截断）。
 */
export function safeEntryPath(raw: string): string | undefined {
  const name = raw.replace(/\\/g, '/').trim();
  if (!name) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(name)) return undefined;
  if (name.startsWith('/') || name.startsWith('//')) return undefined;
  if (/^[A-Za-z]:/.test(name)) return undefined;
  const segs = name.split('/');
  if (segs.some((s) => s === '..')) return undefined;
  const cleaned = segs.filter((s) => s && s !== '.').join('/');
  return cleaned || undefined;
}

/** Unix 模式下是否为符号链接（external attrs 高 16 位是 st_mode） */
function isSymlink(externalAttrs: number): boolean {
  const mode = (externalAttrs >>> 16) & 0xffff;
  // S_IFLNK = 0xA000
  return (mode & 0xf000) === 0xa000;
}

/**
 * 读取 zip。
 *
 * 返回 `ok=false` 时 `entries` 为空（不做「部分成功」——半个包解出来比失败更难查）。
 */
export function readZip(buf: Buffer): ZipReadResult {
  const skipped: string[] = [];
  const fail = (reason: string): ZipReadResult => ({ ok: false, entries: [], reason, skipped });

  if (buf.length < 22) return fail('文件太小，不是 zip');
  if (buf.readUInt32LE(0) !== LOC_SIG && buf.readUInt32LE(0) !== 0x08074b50) {
    // 允许空档案（以 EOCD 开头）与带数据描述符的档案，但至少要能找 EOCD
    // 这里只做粗判：真正的判据是 EOCD 存在
  }
  const eocd = findEocd(buf);
  if (eocd < 0) return fail('找不到 zip 中央目录（可能不是 zip 或已损坏）');

  const total = buf.readUInt16LE(eocd + 10);
  const cenSize = buf.readUInt32LE(eocd + 12);
  const cenOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cenSize === 0xffffffff || cenOffset === 0xffffffff) {
    return fail('这是 Zip64 档案，当前不支持（本地包不会有这种体积）');
  }
  if (total > MAX_ENTRIES) return fail(`条目数 ${total} 超过上限 ${MAX_ENTRIES}`);
  if (cenOffset + cenSize > buf.length) return fail('中央目录越界，文件可能被截断');

  const entries: ZipEntry[] = [];
  let p = cenOffset;
  let outBytes = 0;

  for (let i = 0; i < total; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) {
      return fail('中央目录条目损坏');
    }
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const externalAttrs = buf.readUInt32LE(p + 38);
    const localOff = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/')) {
      skipped.push(rawName); // 目录条目
      continue;
    }
    if (isSymlink(externalAttrs)) {
      skipped.push(`${rawName}（符号链接，已拒绝）`);
      continue;
    }
    if (flags & 0x1) return fail(`条目 ${rawName} 已加密，无法读取`);

    const safe = safeEntryPath(rawName);
    if (!safe) return fail(`条目路径不安全，已中止：${rawName}`);

    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== LOC_SIG) {
      return fail(`条目 ${rawName} 的本地头损坏`);
    }
    const locNameLen = buf.readUInt16LE(localOff + 26);
    const locExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + locNameLen + locExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) return fail(`条目 ${rawName} 数据越界`);

    const raw = buf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(raw);
    } else if (method === 8) {
      try {
        data = inflateRawSync(raw);
      } catch (e) {
        return fail(`条目 ${rawName} 解压失败：${e instanceof Error ? e.message : String(e)}`);
      }
    } else {
      return fail(`条目 ${rawName} 使用了不支持的压缩方式 ${method}`);
    }

    outBytes += data.length;
    if (outBytes > MAX_TOTAL_BYTES) return fail(`解压后总大小超过 ${MAX_TOTAL_BYTES / 1024 / 1024}MB`);

    // 声明的解压后大小与实际不符：当作损坏（防 zip 炸弹的廉价信号）
    if (uncompSize !== 0 && data.length !== uncompSize && method === 0) {
      return fail(`条目 ${rawName} 大小与声明不符`);
    }

    entries.push({ name: safe, data });
  }

  return { ok: true, entries, skipped };
}
