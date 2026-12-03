/**
 * `#891` B2：TVBox 本地资产（用户导入的 `.py` / `.js` 蜘蛛文件）
 *
 * ## 为什么需要它
 * TVBox 的 `api` 通常是一个网络地址；但用户手上经常有**单个蜘蛛文件**（`.py` / `.js`），
 * 没有对应的在线配置。以前这类源只能靠「本地包」整体导入；有了这里，可以**直接多选文件导入**。
 *
 * ## 存储布局
 * ```
 * <DATA_DIR>/tvbox-assets/
 *   index.json                 # 资产清单（原子写）
 *   <sha256前16位>/
 *     <原文件名>               # 文件本体
 * ```
 * 用**内容哈希**而不是自增 id 做目录：
 *   · 同一文件重复导入不产生副本（用户反复点导入不会堆垃圾）；
 *   · 换名但内容相同，也认作同一份；
 *   · 派生源的 api 写 `localpy://<hash>/<file>`，不含任何本机绝对路径 ——
 *     这样源导出/分享时不会泄露 `C:\Users\xxx`，换机器也不会失效（重新导入同内容即可命中同一 hash）。
 *
 * ## 安全边界
 * 文件名只取 basename 并过滤危险字符（防 `../` 穿越）；只接受 `.py` / `.js`；
 * 单文件有大小上限。**内容本身不执行** —— 执行归 C/D/E 阶段的沙箱/侧车。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type TvboxAssetKind = 'py' | 'js';

export interface TvboxAsset {
  /** 内容哈希前 16 位（= 目录名） */
  id: string;
  /** 文件名（已净化） */
  name: string;
  kind: TvboxAssetKind;
  bytes: number;
  createdAt: number;
}

export interface TvboxAssetsStore {
  root: string;
  /** 保存一批文件；同内容只存一份。非法文件进 `errors`，不影响其它文件 */
  save(files: unknown): { saved: TvboxAsset[]; errors: Array<{ name: string; error: string }> };
  list(): TvboxAsset[];
  /** 派生源要用的 api 形态 */
  apiOf(a: TvboxAsset): string;
  /** `localpy://<hash>/<file>` → 磁盘绝对路径（越界/不存在 ⇒ undefined） */
  pathOf(api: string): string | undefined;
}

const MAX_FILES = 50;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const KINDS: readonly TvboxAssetKind[] = ['py', 'js'];

/** 文件名净化：只留 basename + 白名单字符，杜绝 `../` 与路径分隔符 */
export function safeAssetName(raw: string): string | undefined {
  const base = path.basename(String(raw ?? '').replace(/\\/g, '/')).trim();
  if (!base) return undefined;
  const cleaned = base.replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') return undefined;
  return cleaned.length > 120 ? cleaned.slice(0, 120) : cleaned;
}

function kindOf(name: string): TvboxAssetKind | undefined {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.py') return 'py';
  if (ext === '.js') return 'js';
  return undefined;
}

/** 原子写：先写临时文件再 rename，避免写一半断电留下半截文件 */
function writeAtomic(file: string, data: string): void {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

export function createTvboxAssetsStore(dataDir: string): TvboxAssetsStore {
  const root = path.join(dataDir, 'tvbox-assets');
  const indexFile = path.join(root, 'index.json');

  const readIndex = (): TvboxAsset[] => {
    try {
      const j = JSON.parse(fs.readFileSync(indexFile, 'utf8')) as unknown;
      return Array.isArray(j) ? (j.filter((x) => x && typeof x === 'object') as TvboxAsset[]) : [];
    } catch {
      return [];
    }
  };

  const writeIndex = (items: TvboxAsset[]): void => {
    fs.mkdirSync(root, { recursive: true });
    writeAtomic(indexFile, JSON.stringify(items, null, 1));
  };

  const apiOf = (a: TvboxAsset): string => `${a.kind === 'py' ? 'localpy' : 'localjs'}://${a.id}/${encodeURIComponent(a.name)}`;

  return {
    root,
    apiOf,

    save(input: unknown) {
      const saved: TvboxAsset[] = [];
      const errors: Array<{ name: string; error: string }> = [];
      const files = Array.isArray(input) ? input : [];
      if (files.length > MAX_FILES) {
        return { saved, errors: [{ name: '*', error: `一次最多 ${MAX_FILES} 个文件` }] };
      }

      const index = readIndex();
      const byId = new Map(index.map((a) => [`${a.id}/${a.name}`, a]));

      for (const item of files) {
        const o = item as { name?: unknown; text?: unknown } | null;
        const rawName = typeof o?.name === 'string' ? o.name : '';
        const text = typeof o?.text === 'string' ? o.text : '';
        const name = safeAssetName(rawName);
        if (!name) {
          errors.push({ name: rawName || '(空名)', error: '文件名非法' });
          continue;
        }
        const kind = kindOf(name);
        if (!kind || !KINDS.includes(kind)) {
          errors.push({ name, error: '只支持 .py / .js 蜘蛛文件' });
          continue;
        }
        if (!text.trim()) {
          errors.push({ name, error: '内容为空' });
          continue;
        }
        const bytes = Buffer.byteLength(text, 'utf8');
        if (bytes > MAX_FILE_BYTES) {
          errors.push({ name, error: `超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 上限` });
          continue;
        }

        const id = createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
        const key = `${id}/${name}`;
        const exist = byId.get(key);
        if (exist) {
          // 同内容同文件名：不重复写盘，但要让调用方拿到（用户可能想重新导入同一批）
          saved.push(exist);
          continue;
        }

        try {
          const dir = path.join(root, id);
          fs.mkdirSync(dir, { recursive: true });
          writeAtomic(path.join(dir, name), text);
          const asset: TvboxAsset = { id, name, kind, bytes, createdAt: Date.now() };
          index.push(asset);
          byId.set(key, asset);
          saved.push(asset);
        } catch (e) {
          errors.push({ name, error: `写入失败：${e instanceof Error ? e.message : String(e)}` });
        }
      }

      if (saved.length) writeIndex(index);
      return { saved, errors };
    },

    list() {
      return readIndex();
    },

    pathOf(api: string) {
      const m = /^local(py|js):\/\/([0-9a-f]{16})\/(.+)$/i.exec(String(api ?? '').trim());
      if (!m) return undefined;
      const id = m[2] ?? '';
      let name: string;
      try {
        name = decodeURIComponent(m[3] ?? '');
      } catch {
        return undefined;
      }
      const safe = safeAssetName(name);
      if (!safe || safe !== name) return undefined; // 只认已净化的名字，防穿越
      const p = path.join(root, id, safe);
      const norm = path.normalize(p);
      if (!norm.startsWith(path.normalize(root))) return undefined;
      return fs.existsSync(norm) ? norm : undefined;
    },
  };
}
