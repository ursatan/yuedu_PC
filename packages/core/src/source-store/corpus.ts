/**
 * **本地语料读取**：从 `data/yuedu.db` 取源（`#1042` 起语料唯一来源）。
 *
 * ## 为什么改成读库
 * 以前测试/探针读 `data/seed/bookSource.json` / `rssSource.json` —— 那是「一次性拉下来的物料快照」。
 * 现在源库（`data/yuedu.db`）才是唯一真相：开发者自己导入/新建源，各人语料可以不同。
 * 于是约定：
 *   · 语料**只**从库读；库不在/为空 ⇒ 用例**跳过**（不是 ENOENT 失败，也不是把数量写死）；
 *   · 不给任何包加 sqlite 依赖 —— 走 Node 内置 `node:sqlite`（只读打开，不建表、不迁移）。
 *
 * ## 边界
 * 本模块**只读**：`readOnly` 打开、只 `SELECT`。写库一律走 `SourceDb`（服务端/导入链路）。
 */
import { existsSync } from 'node:fs';

interface SqlStatement {
  all(...args: unknown[]): unknown;
}
interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  close(): void;
}
interface SqliteModule {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqlDatabase;
}

/** 同步取 `node:sqlite`（与 `source-store/sqlite.ts` 同一手法，避免 import 语句被 esbuild 处理） */
function loadSqlite(): SqliteModule | undefined {
  const g = process as unknown as { getBuiltinModule?: (id: string) => unknown };
  const mod = (typeof g.getBuiltinModule === 'function' ? g.getBuiltinModule('node:sqlite') : undefined) as SqliteModule | undefined;
  return mod && typeof mod.DatabaseSync === 'function' ? mod : undefined;
}

/** 语料里的一条源（`raw` 已解析，类型未知 —— 调用方自己按引擎判） */
export type CorpusSource = Record<string, unknown>;

export interface CorpusReadResult {
  /** 读到的源；`file` 不存在 / 表不存在 / 驱动不可用时为空数组 */
  sources: CorpusSource[];
  /** 为什么是空的（用于打日志，别让「跳过」看起来像「通过」） */
  reason?: string;
}

/**
 * 从源库读全部源（可选按 `kind` 过滤）。
 *
 * @param file `data/yuedu.db` 的绝对路径
 * @param kind `legado` / `rss` / `maccms` / `tvbox`；省略 = 全都要
 */
export function loadCorpusFromDb(file: string, kind?: string): CorpusReadResult {
  if (!existsSync(file)) return { sources: [], reason: `源库不存在：${file}` };
  const sqlite = loadSqlite();
  if (!sqlite) return { sources: [], reason: '当前 Node 不支持 node:sqlite（需 ≥22.5）' };
  let db: SqlDatabase | undefined;
  try {
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    const rows = db
      .prepare(kind ? 'SELECT raw FROM sources WHERE kind = ? ORDER BY added_at' : 'SELECT raw FROM sources ORDER BY added_at')
      .all(...(kind ? [kind] : [])) as Array<{ raw?: unknown }>;
    const sources: CorpusSource[] = [];
    for (const r of rows) {
      if (typeof r?.raw !== 'string') continue;
      try {
        const parsed = JSON.parse(r.raw) as unknown;
        if (parsed && typeof parsed === 'object') sources.push(parsed as CorpusSource);
      } catch {
        /* 单条坏数据不影响整批 */
      }
    }
    return sources.length ? { sources } : { sources: [], reason: `源库为空${kind ? `（kind=${kind}）` : ''}：${file}` };
  } catch (e) {
    return { sources: [], reason: `读源库失败：${e instanceof Error ? e.message : String(e)}` };
  } finally {
    try {
      db?.close();
    } catch {
      /* 关不掉不影响结果 */
    }
  }
}
