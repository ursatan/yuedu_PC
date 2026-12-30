/**
 * 源医生路由簇（批4 C4-2 从 `app.ts` 原样搬移；Task5 二次拆分：本文件改为纯装配）。
 *
 * 这一簇是「发现页/详情页规则能不能跑」的唯一入口，链路是
 * `fetchProbePage`（同 `/api/proxy` 的网络通路）→ 撞盾则 `passChallengeViaBrowser` →
 * 规则求值全在 core（本文件只做 IO 与错误归因）。搬移纪律：逐字搬移，判据与文案不改。
 *
 * 拆分（按原注册段切口，不按行数硬切）：
 *  · `doctor/shared.ts`    —— 共用取页/过盾/源变量/取标题（判据只有一份）
 *  · `doctor/probe.ts`     —— `/probe`、`/selector-probe`
 *  · `doctor/run.ts`       —— `/reach`、`/search-probe`
 *  · `doctor/materials.ts` —— `/material`、`/format`、`/login-ui`
 *  · `doctor/patrol.ts`    —— `/fetch-page`、`/explore-probe`
 *
 * ⚠️ `app.printRoutes()` 对**注册顺序敏感**：下面四行调用的顺序必须与拆分前
 * 九个端点的注册顺序逐一对应，不许调换。
 */
import type { FastifyInstance } from 'fastify';
import { createDoctorHelpers, type DoctorRoutesDeps } from './doctor/shared';
import { registerProbeRoutes } from './doctor/probe';
import { registerRunRoutes } from './doctor/run';
import { registerMaterialsRoutes } from './doctor/materials';
import { registerPatrolRoutes } from './doctor/patrol';

export type { DoctorRoutesDeps, DoctorSharedHelpers } from './doctor/shared';

export function registerDoctorRoutes(app: FastifyInstance, deps: DoctorRoutesDeps): void {
  const shared = createDoctorHelpers(deps);
  const all = { ...deps, ...shared };
  registerProbeRoutes(app, all);
  registerRunRoutes(app, all);
  registerMaterialsRoutes(app, all);
  registerPatrolRoutes(app, all);
}
