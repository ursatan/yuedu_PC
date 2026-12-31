/**
 * 源库落盘层（`#651`）—— 把 `hub` 的内存态与 **唯一** 的 SQLite 源库对起来。
 *
 * 这个文件是 `source-overlay.ts`（旧的 JSON 覆盖层）的**替代品**，方法名保持一一对应，
 * 目的是让 `index.ts` 的改动尽量小、可审查（同一个调用点只换实现，不换语义）。
 *
 * ## 旧实现的两个硬伤（为什么必须换）
 * 1. **两处存储**：文件源 `data/sources/book-482/*.json`（id = 文件名）+ 用户源
 *    `data/imported-sources.json`（id = `deriveId(bookSourceUrl)`）。同一个源可能在两处
 *    各存一份且 id 不同（实测 速读谷 / 📚木里聚合）⇒ 按名字去一处找就会「找不到」。
 * 2. **文件名当身份**：文件名必须 `safeSourceId` 安全化，而安全化是**多对一**的
 *    （`#640` 已因此加指纹补偿）。身份被文件名绑架，是 id 漂移的根。
 *
 * ## 现在的语义
 * · 一行一源：`id`（路由/书架引用的别名）+ `identity`（= `bookSourceUrl`，唯一索引，对齐上游主键）；
 * · 删除 = 整行搬进 `sources_trash`（**raw 一起搬**）⇒ 任何源都可恢复，不再分「文件源/用户源」；
 * · 开关 = 同一行的三个 int 列，不再有「文件源的开关寄存在覆盖层」这种两套映射。
 *
 * @see packages/core/src/source-store/sqlite.ts  存储本体（含上游口径与 2000 源实测）
 */
import type { EngineHub } from '@yuedu/facade';
import type { SourceDb, SourceTrashRow } from '@yuedu/core';
// P0：回收站的展示结构**唯一声明**在契约层（前端 `apps/web/src/api.ts` 的 `TrashItem` 是同一份）。
// 此前这里和前端各手写一份，两边漂了编译器不报错。
import type { TrashItem } from '@yuedu/core/contract';
// R108（F-02）：启动阶段打点（`YUEDU_BOOT_TRACE=1` 才输出）
import { bootMark } from './boot-trace';
export type { TrashItem };

export interface ApplyResult {
  /** 从库里恢复到 hub 的条数 */
  restored: number;
  /** 库里压根没有、因此「压不住」的条数（旧实现的墓碑概念，这里恒 0，保留字段兼容日志） */
  tombstoned: number;
  failed: number;
  /** 开关回填条数（现在开关与 raw 同行，理论上不再需要单独回填；字段保留给日志） */
  restated: number;
}

export class SourceDbLayer {
  /** 待落盘的 id（`remember` 攒、`persist` 一次事务写） */
  private pending = new Set<string>();

  constructor(
    private readonly db: SourceDb,
    private readonly hub: EngineHub,
  ) {}

  /** 全库条数（诊断/日志用） */
  get size(): number {
    return this.db.count();
  }

  /**
   * 启动装载：把库里每一行 `importSource` 进 hub。
   *
   * ⚠️ 必须在 Cookie 恢复**之前**调用（`#483`：源没注册就先恢复 Cookie ⇒ 静默全丢）。
   * ⚠️ 编译失败的源不能拖垮整个启动：逐条 try，失败计数 + 打名字（铁律 3：兜底必须留痕）。
   */
  apply(): ApplyResult {
    const tRead = Date.now();
    const { rows, broken } = this.db.loadWithStats();
    // R108（F-02）：把「读表 + JSON.parse」与「逐条 detect + compile」分开记账（`YUEDU_BOOT_TRACE=1`）
    bootMark(`源库：读表 ${rows.length} 行耗时 ${Date.now() - tRead}ms`);
    const tLoop = Date.now();
    let restored = 0;
    let failed = 0;
    /** `#652` 装载时纠正过 kind 的行（落盘一次，别每次启动都靠兜底） */
    const retyped: Array<{ id: string; from: string; to: string; name?: string }> = [];
    const failedNames: string[] = [];
    for (const row of rows) {
      try {
        const got = this.hub.importSource(row.raw, {
          id: row.id,
          preferred: row.kind,
          state: row.state,
          ...(row.name ? { name: row.name } : {}),
          // `#1070` 启动恢复**不发新号**：这些源早就有自己的 customOrder（含置顶的负数），
          // 若按「新源入库」处理，每次重启都会把全库序号重排一遍。
          preserveOrder: true,
          /**
           * R117（F-25 方案 A）：`row.lite` ⇒ 这条 raw 缺 `jsLib`/`ruleContent`（启动不读那 45.7% 字节）。
           * 引擎/编辑器真正要用规则时走 `hydrate()` 从库里按 id 取整行（同步、单行 ~13 KB）。
           */
          ...(row.lite ? { lite: true as const, hydrate: () => this.db.fullRaw(row.id) } : {}),
          /**
           * R123（F-25 二期）：`raw_boot` 已不含 `exploreUrl`/`loginUrl` ⇒ 能力事实只能从列读
           * （写库时由 `deriveSourceFacts` 算好）。旧口径的行没有这一份 ⇒ 不传，投影侧从 raw 现算。
           */
          ...(row.caps ? { caps: row.caps } : {}),
        });
        restored++;
        /**
         * `#652` **kind 列存错要写回**：`registry.detect` 现在把 `preferred` 当提示（认不出就自动识别），
         * 于是「kind=legado 但 raw 其实是 RSS/CMS」的源能装起来了 —— 但库里那列仍是错的
         * （界面显示错引擎、每次启动都要走一次兜底）。这里按实际识别结果回写，
         * 一条日志说明改了什么（铁律：兜底必须留痕）。
         */
        if (got.kind !== row.kind) {
          this.db.upsert({
            id: row.id,
            identity: row.identity,
            name: row.name,
            kind: got.kind,
            /**
             * R117（F-25）：`row.raw` 可能是**轻量版**（缺 `jsLib`/`ruleContent`）——
             * 整行写回会把完整规则抹掉，所以这里必须显式取整行 raw。
             */
            raw: (row.lite ? this.db.fullRaw(row.id) : undefined) ?? row.raw,
            state: row.state,
            addedAt: row.addedAt,
            updatedAt: Date.now(),
          });
          retyped.push({ id: row.id, from: row.kind, to: got.kind, ...(row.name ? { name: row.name } : {}) });
        }
      } catch (e) {
        failed++;
        if (failedNames.length < 10) failedNames.push(`${row.name ?? row.id}: ${e instanceof Error ? e.message.slice(0, 80) : String(e)}`);
      }
    }
    if (retyped.length) {
      console.log(
        `[yuedu] 源库里 ${retyped.length} 条 kind 与内容不符，已按实际识别写回：` +
          retyped.map((r) => `${r.name ?? r.id}(${r.from}→${r.to})`).join('、'),
      );
    }
    if (failed) {
      console.error(`[yuedu] 源库里有 ${failed} 条编译失败，已跳过（不影响其它源）：\n  ` + failedNames.join('\n  '));
    }
    if (broken) {
      console.error(`[yuedu] 源库里有 ${broken} 行 raw 不是合法 JSON，已跳过（可用 scripts/src.mts 查看）`);
    }
    bootMark(`源库：逐条 importSource ${restored} 条耗时 ${Date.now() - tLoop}ms`);
    return { restored, tombstoned: 0, failed, restated: 0 };
  }

  /**
   * R117（F-25）：老库（schema v1 没有 `raw_boot`）的**回填**，必须在 listen **之后**做。
   *
   * 实测（1135 条 v1 库副本、桌面 bundle）：这段要 **2.6 s**（1135 行 UPDATE + 重写行内的
   * `jsLib`/`ruleContent` 页面），放在启动路径上等于「升级后第一次打开多等 2.6 秒」。
   * 它对**本次**启动毫无用处（本次读的是完整 raw），只影响下一次 ⇒ 端口通了再趁空闲做。
   *
   * 只跑一次（同一进程内幂等）；失败只 warn（下次启动会再试）。
   */
  backfillBootInIdle(): void {
    if (this.bootBackfilled) return;
    this.bootBackfilled = true;
    const t = Date.now();
    try {
      const filled = this.db.backfillBoot();
      if (filled) console.log(`[yuedu] 源库 raw_boot 回填 ${filled} 行（${Date.now() - t}ms，下次启动读表更快）`);
    } catch (e) {
      console.warn(`[yuedu] 源库 raw_boot 回填失败（不影响使用）：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** `backfillBootInIdle()` 的幂等闸 */
  private bootBackfilled = false;

  /**
   * 记一条改动（**只排队，不写盘**）。
   * 批量导入时调用方会循环 `remember` 再 `persist` ⇒ 一次事务写完（2000 条 ≈ 3.1s）。
   */
  remember(id: string): void {
    if (!this.hub.sources.has(id)) return;
    this.pending.add(id);
  }

  /** 把排队的改动落盘（一个事务）。失败要喊出来 —— 静默失败等于「导出成功但重启就丢」。 */
  persist(): void {
    if (!this.pending.size) return;
    const rows: Array<Parameters<SourceDb['upsert']>[0]> = [];
    for (const id of this.pending) {
      const s = this.hub.sources.get(id);
      if (!s) continue; // 已被删：不写（删除走 forget）
      /**
       * R117（F-25）：lite 源（启动只读了轻量 raw）**不能把轻量版写回库** —— 那会永久丢掉
       * `jsLib`/`ruleContent`。写之前先补水；补不上（raw 坏）就整条跳过并留痕，
       * 宁可这次改动没落盘，也不动库里那份完整规则。
       */
      const src = this.hub.hasLiteSource(id) ? this.hub.fullSource(id) : s;
      if (!src) continue;
      if (this.hub.hasLiteSource(id)) {
        console.warn(`[yuedu] 源 ${id}（${s.name ?? '-'}）补水失败，本次跳过落盘以免覆盖完整规则；重启后该改动会丢`);
        continue;
      }
      rows.push({
        id: src.id,
        // identity 交给库里按 raw 现算（`sourceIdentityOf`）——避免这里再造一份判据
        ...(src.name ? { name: src.name } : {}),
        kind: src.kind,
        raw: src.raw,
        state: src.state,
        // `#1070` 列与 raw 保持同步：排序的**权威**仍是 raw.customOrder（facade listSources），
        // 这里写进来是为了让 SQL 侧也能直接排序/排查，不必每次翻 JSON。
        customOrder: (() => {
          const v = (src.raw as Record<string, unknown> | undefined)?.['customOrder'];
          return typeof v === 'number' && Number.isFinite(v) ? v : 0;
        })(),
        addedAt: src.addedAt,
        updatedAt: Date.now(),
      });
    }
    this.pending.clear();
    if (!rows.length) return;
    try {
      this.db.upsertMany(rows);
    } catch (e) {
      console.error('[yuedu] 源库落盘失败（改动只在内存，重启会丢）：', e instanceof Error ? e.message : e);
    }
  }

  /** 兼容旧调用：同步 API 下 persist 已经是同步的，「等写完」立刻兑现 */
  whenIdle(): Promise<void> {
    this.persist();
    return Promise.resolve();
  }

  /** 退出前最后刷一次（`index.ts` 的 shutdown 钩子） */
  flushSync(): void {
    this.persist();
  }

  /**
   * 退出前**同步**关掉源库连接（`SourceDb.close()`，幂等）。
   *
   * 为什么必须关：源库与用户数据存储是**两个** `DatabaseSync` 句柄，都开在同一个
   * `<data>/yuedu.db` 上。只 flush 不 close ⇒ 句柄跟着进程悬着，Windows 上库文件删不掉
   * （`EBUSY`，实测等 10s 仍失败）；POSIX 允许删已打开文件，所以 Linux 上从来看不出来。
   */
  close(): void {
    this.db.close();
  }

  /** 只改开关（不重写 raw：用户拖一下开关不该动 2000 行库） */
  setState(id: string, state: Parameters<SourceDb['setState']>[1]): boolean {
    return this.db.setState(id, state);
  }

  /**
   * 删除 → 进回收站。
   *
   * 调用顺序与旧实现一致：`index.ts` 是**先 `hub.removeSource` 再调这里**，
   * 所以 `snap` 是唯一还能拿到 raw 的来源（hub 里已经没了）。拿不到就退化成
   * 「从库里查一行」——数据库里一定有（除非刚建还没落盘）。
   */
  forget(
    id: string,
    snap?: { kind?: string; name?: string; raw?: unknown; state?: unknown; addedAt?: number },
  ): void {
    const stored = this.db.get(id);
    const raw = stored?.raw ?? snap?.raw;
    if (raw === undefined) {
      // 两边都没有 raw（极端的「刚 import 还没 persist 就删」）⇒ 只能记个 id 进回收站，
      // 但恢复不了。必须留痕，否则用户会以为是静默丢数据。
      console.warn(`[yuedu] 删除源 ${id} 时拿不到 raw，回收站里这条将无法恢复`);
    }
    this.pending.delete(id);
    this.db.moveToTrash({
      id,
      identity: stored?.identity ?? '',
      ...(stored?.name ?? snap?.name ? { name: (stored?.name ?? snap?.name) as string } : {}),
      kind: stored?.kind ?? snap?.kind ?? 'legado',
      raw: raw ?? null,
      addedAt: stored?.addedAt ?? snap?.addedAt ?? Date.now(),
    });
  }

  /** 回收站清单（前端回收站对话框直接吃这个） */
  trashList(): TrashItem[] {
    return this.db.trashList().map((t: SourceTrashRow) => ({
      id: t.id,
      ...(t.name ? { name: t.name } : {}),
      ...(t.kind ? { kind: t.kind } : {}),
      deletedAt: t.deletedAt,
      fileBacked: false,
      hasRaw: true,
    }));
  }

  /** 回收站里的 id（前端用它判断「恢复入口」要不要显示） */
  removedIds(): string[] {
    return this.db.trashList().map((t) => t.id);
  }

  /**
   * 恢复所选（`#269`/`#645` 语义保持：只恢复所选，不是清空）。
   *
   * 恢复动作 = 从回收站搬回 `sources` + 重新 `importSource` 进 hub。
   * 编译不过（raw 被改坏）⇒ 搬回回收站，不让用户白白丢一条。
   */
  restoreSome(ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue;
      const t = this.db.trashGet(id);
      if (!t) continue;
      try {
        this.hub.importSource(t.raw, {
          id: t.id,
          preferred: t.kind,
          ...(t.name ? { name: t.name } : {}),
        });
      } catch (e) {
        console.error('[yuedu] 回收站恢复失败（编译不过，留在回收站）：', t.name ?? t.id, e instanceof Error ? e.message : e);
        continue;
      }
      /**
       * 只 `dropTrash` 不 `upsert`：`importSource` 之后这一行要**重新落盘**，
       * 直接交给 `remember` + `persist`（同一次改动只写一遍）。
       */
      this.db.dropTrash(id);
      this.remember(id);
      n++;
    }
    if (n) this.persist();
    return n;
  }

  /** 恢复全部（旧接口 `clear-removed` 的语义） */
  clearRemoved(): number {
    return this.restoreSome(this.removedIds());
  }

  /**
   * 永久删除：从回收站丢掉。
   * 与旧实现的差别：旧版对「文件源」只记墓碑、**文件不删**；现在没有文件了 ⇒ 一律真删。
   */
  purgeSome(ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue;
      if (this.db.dropTrash(id)) n++;
    }
    return n;
  }

  /**
   * R65（B4 收口）真删之后压缩库文件（见 `SourceDb.vacuum`）。
   *
   * 为什么放在**层**而不是路由：清空回收站（路由）与数据管理页「压缩数据库」是两条入口，
   * 压缩口径必须只有一份；路由只负责把结果回给前端。
   */
  vacuum(): ReturnType<SourceDb['vacuum']> {
    return this.db.vacuum();
  }

  /** 直接暴露底层库（迁移脚本/诊断用） */
  get raw(): SourceDb {
    return this.db;
  }
}
