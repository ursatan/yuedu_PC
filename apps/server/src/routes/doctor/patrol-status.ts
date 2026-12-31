/**
 * `#552` / `#558` **离线巡检的状态出口与间隔配置**（R46 从 `app.ts` 原样搬移）。
 *
 * 四条路由：看结果（前端轮询）/ 手动跑一轮 / 读间隔 / 写间隔。
 * 巡检实例本身仍由 `app.ts` 构造（它要接批处理子进程与 `hub.validateAll`），
 * 这里只接收实例并按原位置注册 —— 顺序即 `printRoutes` 契约。
 *
 * ⚠️ 与 `doctor/patrol.ts` 不是一回事：那个文件是「体检的取页/发现探针」，
 * 本文件是**巡检调度**的对外出口。
 */
import type { FastifyInstance } from 'fastify';
import {
  PATROL_DEFAULT_HOURS,
  PATROL_HOUR_OPTIONS,
  patrolHours,
  setPatrolHours,
  type createDoctorPatrol,
} from '../../doctor-patrol';

export interface DoctorPatrolStatusDeps {
  dataDir: string;
  patrol: ReturnType<typeof createDoctorPatrol>;
}

export function registerDoctorPatrolStatusRoutes(app: FastifyInstance, deps: DoctorPatrolStatusDeps): void {
  const { dataDir, patrol } = deps;

  /**
   * **巡检结果出口**（前端轮询用）。
   *
   * `?since=<ms>` = 前端「已消费到哪一轮」的游标 ⇒ 只有 `at > since` 才带 `toast`，
   * 否则同一条播报会每 5 分钟弹一次（这正是「轮询方案」必须解决的唯一问题）。
   * 关掉开关时显式回 `disabled` —— 「没有数据」不能看起来像「坏了」。
   */
  app.get<{ Querystring: { since?: string } }>('/api/doctor/patrol', async (req) => {
    const n = Number(req.query.since ?? '');
    return patrol.view(Number.isFinite(n) && n > 0 ? n : undefined);
  });

  /** 手动触发一轮（用户不想等下一个间隔；也用于验证巡检本身有没有在工作） */
  app.post('/api/doctor/patrol/run', async () => {
    const snap = await patrol.run();
    if (!snap) return { ok: false, error: 'PATROL_FAILED（看服务端日志）' };
    return { ok: true, ...patrol.view() };
  });

  /**
   * `#558` **巡检间隔**（用户：「巡检频率太高，设置页提供接口」）。
   *
   * 只给四档：24h / 3天 / 7天 / 30天，默认 7 天。取回的值里同时带「当前生效」与「选项」，
   * 前端不必自己算 —— 也避免前端硬编码一份档位、后端另一份（两处漂移）。
   */
  app.get('/api/doctor/patrol/config', async () => ({
    hours: patrolHours(dataDir),
    options: PATROL_HOUR_OPTIONS,
    defaultHours: PATROL_DEFAULT_HOURS,
    everyMs: patrol.everyMs(),
    /** 环境变量钉死了就不让改（改了也不生效，说清楚比让人白点一次好） */
    pinned: Number(process.env['YUEDU_DOCTOR_PATROL_EVERY_MS'] ?? '') > 0,
  }));

  app.post<{ Body: { hours?: number } }>('/api/doctor/patrol/config', async (req, reply) => {
    if (Number(process.env['YUEDU_DOCTOR_PATROL_EVERY_MS'] ?? '') > 0) {
      return reply.code(409).send({
        error: 'PINNED_BY_ENV',
        detail: '巡检间隔被环境变量 YUEDU_DOCTOR_PATROL_EVERY_MS 钉住了，改设置不会生效',
      });
    }
    const hours = Number(req.body?.hours);
    const w = setPatrolHours(dataDir, hours);
    if (!w.ok) return reply.code(400).send({ error: 'BAD_HOURS', detail: w.error });
    const ms = patrol.setEveryMs(hours * 3_600_000);
    return { ok: true, hours, options: PATROL_HOUR_OPTIONS, everyMs: ms };
  });
}
