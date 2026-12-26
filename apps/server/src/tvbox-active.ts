/**
 * `#919` TVBox「当前启用仓库」台账。
 *
 * 用户口径：点击订阅项即启用该仓；启用新仓时要清掉**上一个仓导入的那批源**，
 * 避免源列表无限膨胀（现网已 800~900 条），同时**不能误伤用户自己手动加的源**。
 *
 * 做法：启用成功后把「本次导入的源 id + 当时 raw 的指纹」记进独立 JSON；
 * 下次启用时只清理「上一份台账里有、新一批没有、且 raw 指纹没变」的 id。
 *  · 手动添加的源不在台账里 ⇒ 永远不碰；
 *  · 用户改过的源指纹变了 ⇒ 保留（宁可少清，不可误删）；
 *  · 新仓也包含的源（跨仓大量重叠）不删，直接原地更新。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ActiveSourceRef {
  id: string;
  /** 导入时 raw 的 SHA1 前 16 位 —— 用户改过 raw 就不再匹配 */
  sig: string;
}

export interface ActiveTvboxRepo {
  subscriptionId: string;
  /** 线路名（订阅项名称） */
  name: string;
  url: string;
  sources: ActiveSourceRef[];
  importedAt: number;
}

export interface TvboxActiveStore {
  file: string;
  get(): ActiveTvboxRepo | null;
  set(rec: ActiveTvboxRepo): void;
  clear(): void;
}

/** 规范化 JSON（对象键排序）：指纹只看内容，不受键顺序影响 */
function canonicalJson(value: unknown): string {
  return (
    JSON.stringify(value, (_key, v: unknown) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
      const obj = v as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(obj).sort()) sorted[k] = obj[k];
      return sorted;
    }) ?? ''
  );
}

/** raw 指纹（只用于「是否被用户改过」，不做安全用途） */
export function sourceSignature(raw: unknown): string {
  let text: string;
  try {
    text = canonicalJson(raw);
  } catch {
    text = String(raw);
  }
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

/**
 * 从上一份台账里挑出**可以安全删除**的源 id：
 *  · 不在新一批里（新仓仍包含的源要保留）；
 *  · 当前库里仍存在，且 raw 指纹与导入时一致（用户改过就保留）。
 */
export function staleSourceIds(
  prev: ActiveTvboxRepo | null,
  nextIds: ReadonlySet<string>,
  currentSig: (id: string) => string | undefined,
): string[] {
  if (!prev) return [];
  // 同一 id 可能在多线路里重复出现（互相覆盖共享站）；按最后一次导入的指纹去重
  const latest = new Map<string, ActiveSourceRef>();
  for (const ref of prev.sources) latest.set(ref.id, ref);
  const out: string[] = [];
  for (const ref of latest.values()) {
    if (nextIds.has(ref.id)) continue;
    if (currentSig(ref.id) !== ref.sig) continue;
    out.push(ref.id);
  }
  return out;
}

function writeAtomic(file: string, data: string): void {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

function coerce(raw: unknown): ActiveTvboxRepo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Partial<ActiveTvboxRepo>;
  const subscriptionId = typeof r.subscriptionId === 'string' ? r.subscriptionId : '';
  const name = typeof r.name === 'string' ? r.name : '';
  const url = typeof r.url === 'string' ? r.url : '';
  if (!subscriptionId || !url) return null;
  const sources: ActiveSourceRef[] = [];
  for (const item of Array.isArray(r.sources) ? r.sources : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const x = item as Partial<ActiveSourceRef>;
    if (typeof x.id !== 'string' || !x.id || typeof x.sig !== 'string') continue;
    if (sources.some((s) => s.id === x.id)) continue;
    sources.push({ id: x.id, sig: x.sig });
  }
  return {
    subscriptionId,
    name,
    url,
    sources,
    importedAt: typeof r.importedAt === 'number' && Number.isFinite(r.importedAt) ? r.importedAt : 0,
  };
}

export function createTvboxActiveStore(dir: string): TvboxActiveStore {
  const file = path.join(dir, 'tvbox-active-repo.json');
  return {
    file,
    get() {
      try {
        return coerce(JSON.parse(fs.readFileSync(file, 'utf8')) as unknown);
      } catch {
        return null;
      }
    },
    set(rec) {
      fs.mkdirSync(dir, { recursive: true });
      writeAtomic(file, JSON.stringify(rec, null, 2) + '\n');
    },
    clear() {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* 删不掉也不影响下一次覆盖写 */
      }
    },
  };
}
