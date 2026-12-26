/**
 * `/api/blobs/:key` 二进制读写（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * 封面字节的唯一出口（`coverBlobKey` 写入的 blob）；响应头（content-type / cache-control）
 * 与 404 语义原样保留 —— 前端 `<img>` 直接引用这个地址。
 */
import type { FastifyInstance } from 'fastify';
import type { UserDataRoutesDeps } from './shared';

export function registerBlobsRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): void {
  const { blobStore } = deps;

/** 回读 blob（自定义封面的实际字节）。`type` 来自索引（上传时记的），不是猜的。 */
app.get<{ Params: { key: string } }>('/api/blobs/:key', async (req, reply) => {
  const key = String(req.params?.key ?? '');
  if (!key) return reply.code(400).send({ error: 'KEY_REQUIRED' });
  const meta = blobStore.stat(key);
  if (!meta) return reply.code(404).send({ error: 'BLOB_NOT_FOUND', key });
  const buf = blobStore.get(key);
  if (!buf) return reply.code(404).send({ error: 'BLOB_NOT_FOUND', key });
  return reply
    .header('content-type', meta.type ?? 'application/octet-stream')
    .header('cache-control', 'private, max-age=86400')
    .send(Buffer.from(buf));
});
}
