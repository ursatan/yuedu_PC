/**
 * `#1041` **工坊「能力缺口」面板**（R46 从 `app.ts` 原样搬移）：
 * 按「方法 × 源数」聚合全量源的 L131 缺口。
 *
 * 与 `scripts/source-doctor.mts` 读**同一份判据**（core `summarizeJavaGaps` → L131 `missingJavaUsages`），
 * 这里只负责给语料：当前源库的全部源（与 CLI 默认口径一致），`refs` 给全（源 × 字段）⇒ 点一条能定位。
 *
 * ⚠️ 产品输出**不脱敏**：源名/字段路径照实给（用户本地独立使用，信息必须准确）。
 * 与「入库文件脱敏」是两件事，别互相串（见 `docs/ref/privacy-inventory-2026-12-12.md` §8）。
 *
 * 注册位置不变（`/api/doctor/inspect` 之后、离线巡检实例构造之前）——顺序即 `printRoutes` 契约。
 */
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { summarizeJavaGaps } from '@yuedu/core';

export interface DoctorGapRoutesDeps {
  hub: EngineHub;
}

export function registerDoctorGapRoutes(app: FastifyInstance, deps: DoctorGapRoutesDeps): void {
  const { hub } = deps;

  app.get('/api/doctor/java-gaps', async () => {
    const rows = hub.sources.list().map((s) => ({
      id: s.id,
      name: s.name ?? s.id,
      raw: (s.raw ?? {}) as Record<string, unknown>,
    }));
    return { ok: true, ...summarizeJavaGaps(rows) };
  });
}
