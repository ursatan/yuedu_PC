/**
 * 源体检 / 校验任务路由（Task5 二次拆分：
 * `routes/sources.ts` → `routes/sources/{crud,import,health,export}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，4 段）：`GET /api/sources/health/jobs/:id`、
 * `POST /api/sources/health/jobs/:id/cancel`、`GET /api/sources/health`、
 * `GET /api/sources/verify-jobs/:id`。
 *
 * 两张 job 表是**活状态**（声明在 `app.ts` 更靠后）⇒ 用注入的取用函数延迟取值，避免 TDZ。
 */
import type { FastifyInstance } from 'fastify';
import type { HealthJob } from '@yuedu/core/contract';
import type { createSourceHealthStore } from '../../source-health';

/** 体检 job 的最小视图（真实类型 `HealthJobInternal` 是 `app.ts` 的生产端状态） */
export interface HealthJobView {
  state: 'queued' | 'running' | 'done' | 'cancelled' | 'error';
  endedAt?: number;
  ac: { abort(): void };
}

/** 批量校验 job 的只读视图（真实类型 `VerifyJob` 在 `app.ts`） */
export interface VerifyJobView {
  id: string;
  state: 'queued' | 'running' | 'done' | 'error';
  total: number;
  done: number;
  results: unknown[];
  error?: string;
  startedAt: number;
  endedAt?: number;
}

export interface SourceHealthRoutesDeps {
  sourceHealthStore: ReturnType<typeof createSourceHealthStore>;
  /** 批量校验 job 表（活状态，声明在 app.ts 更靠后） */
  getVerifyJobs(): Map<string, VerifyJobView>;
  /** 体检 job 表（活状态，声明在 app.ts 更靠后） */
  getHealthJobs(): Map<string, HealthJobView>;
  publicHealthJob(job: HealthJobView): HealthJob;
}

export function registerSourceHealthRoutes(app: FastifyInstance, deps: SourceHealthRoutesDeps): void {
  const { sourceHealthStore, getVerifyJobs, getHealthJobs, publicHealthJob } = deps;

/** 体检进度/结果（轮询；中止后仍可读到已完成条目） */
app.get<{ Params: { id: string } }>('/api/sources/health/jobs/:id', async (req, reply) => {
  const job = getHealthJobs().get(req.params.id);
  if (!job) return reply.code(404).send({ error: 'JOB_NOT_FOUND' });
  return publicHealthJob(job) satisfies HealthJob;
});

/** 中止体检：不再取新条目 + 中断在途请求；已完成条目保留 */
app.post<{ Params: { id: string } }>('/api/sources/health/jobs/:id/cancel', async (req, reply) => {
  const job = getHealthJobs().get(req.params.id);
  if (!job) return reply.code(404).send({ error: 'JOB_NOT_FOUND' });
  if (job.state === 'queued' || job.state === 'running') {
    job.ac.abort();
    job.state = 'cancelled';
    job.endedAt = Date.now();
  }
  return publicHealthJob(job) satisfies HealthJob;
});

/** 体检结果全表（源管理列表展示质量列/五态；`ids` 可选） */
app.get<{ Querystring: { ids?: string } }>('/api/sources/health', async (req) => {
  const wanted = req.query?.ids
    ? new Set(req.query.ids.split(',').map((x) => x.trim()).filter(Boolean))
    : null;
  const results = sourceHealthStore
    .list()
    .filter((it) => (wanted ? wanted.has(it.id) : true));
  return { results };
});

/** 轮询批量校验任务进度（`#200` 异步队列） */
app.get<{ Params: { id: string } }>('/api/sources/verify-jobs/:id', async (req, reply) => {
  const job = getVerifyJobs().get(req.params.id);
  if (!job) return reply.code(404).send({ error: 'JOB_NOT_FOUND' });
  return {
    id: job.id,
    state: job.state,
    total: job.total,
    done: job.done,
    elapsedMs: (job.endedAt ?? Date.now()) - job.startedAt,
    ...(job.error ? { error: job.error } : {}),
    ...(job.state === 'done' ? { results: job.results } : {}),
  };
});
}
