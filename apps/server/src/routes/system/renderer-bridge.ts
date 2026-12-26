/**
 * 桌面端渲染桥端口登记（R47 从 `app.ts` **原样搬移**）。
 *
 * `/api/internal/renderer` 只做一件事：把桌面端 WebViewProvider 的端口写进装配层的
 * `let renderBridgePort`（渲染器经 `createDeps({ renderBridgePort: () => … })` 读它）。
 * 端口变量仍归 `app.ts` 所有 ⇒ 这里只收 getter/setter，不持有状态。
 *
 * 注册位置不变（`/api/engines` 等探针之前）——`printRoutes` 顺序契约。
 */
import type { FastifyInstance } from 'fastify';

export interface RendererBridgeDeps {
  getPort(): number;
  setPort(port: number): void;
}

export function registerRendererBridgeRoute(app: FastifyInstance, deps: RendererBridgeDeps): void {
  const { getPort, setPort } = deps;

  // 内部：桌面端注册/注销 WebViewProvider 渲染桥端口（本机 127.0.0.1，无鉴权）
  app.post<{ Body: { port?: number } }>('/api/internal/renderer', async (req, reply) => {
    const port = Number(req.body?.port ?? 0);
    setPort(port > 0 ? port : 0);
    return reply.send({ ok: true, renderBridgePort: getPort() });
  });
}
