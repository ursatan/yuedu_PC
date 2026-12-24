/**
 * R64（B4 数据与日志治理）**数据与保留期** —— 设置页那一块的唯一取数口。
 *
 * 两个端点（服务端 `routes/system/maintenance.ts`）：
 *  · `GET  /api/maintenance/data`  —— 五组固定口径的只读盘点；
 *  · `POST /api/maintenance/sweep` —— 立刻跑一轮保留期清扫（与启动后 90s / 每 24h 那轮同一实现）。
 *
 * 为什么不复用 `utils/audio-cache.ts` / 缓存治理面板的封装：那两个回答的是「配额够不够」，
 * 这里回答的是「磁盘上是什么」——两者的数允许不相等（见服务端文件头注），合在一起会互相打脸。
 */

export interface MaintenanceGroup {
  key: string;
  label: string;
  /** 计数单位（条 / 章 / 个 / 文件） */
  units: string;
  items: number;
  bytes: number;
  /** 前端可点的清理入口（没有就是「只能等保留期」） */
  cleanup?: string;
  /** 该组按多少天保留（日志 7 / 正文块 90） */
  retentionDays?: number;
}

export interface MaintenanceData {
  ok: boolean;
  dataDir: string;
  retention: { enabled: boolean; logDays: number; cacheDays: number };
  groups: MaintenanceGroup[];
  totalBytes: number;
}

export interface SweepResult {
  ok: boolean;
  deleted: number;
  bytes: number;
  scanned: number;
  logDays: number;
  cacheDays: number;
  auditFile: string;
}

/** R65：压缩数据库（`VACUUM`）的结果 —— 字节数是库的逻辑大小（页数 × 页大小） */
export interface VacuumResult {
  ok: boolean;
  beforeBytes: number;
  afterBytes: number;
  savedBytes: number;
  freelistBefore: number;
  freelistAfter: number;
}

/** 只读盘点；接口不可用（服务端偏旧）返回 null，由调用方显示一行说明而不是报错 */
export async function fetchMaintenanceData(): Promise<MaintenanceData | null> {
  try {
    const r = await fetch('/api/maintenance/data');
    if (!r.ok) return null;
    return (await r.json()) as MaintenanceData;
  } catch {
    return null;
  }
}

/** 手动跑一轮保留期清扫；失败返回 null（界面只提示「没跑成」，不伪造结果） */
export async function runRetentionSweep(): Promise<SweepResult | null> {
  try {
    const r = await fetch('/api/maintenance/sweep', { method: 'POST' });
    if (!r.ok) return null;
    return (await r.json()) as SweepResult;
  } catch {
    return null;
  }
}

/** R65：压缩数据库（服务端 `VACUUM`）；失败返回 null */
export async function runDbVacuum(): Promise<VacuumResult | null> {
  try {
    const r = await fetch('/api/maintenance/vacuum', { method: 'POST' });
    if (!r.ok) return null;
    return (await r.json()) as VacuumResult;
  } catch {
    return null;
  }
}
