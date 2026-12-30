/**
 * 用户数据路由簇的**共用依赖类型与两个小工具**（Task5 二次拆分：从 `user-data.ts` 原样搬移）。
 *
 * `stripUndefined` 是「先剔 undefined 再落库」的唯一实现（否则契约默认值被覆盖成 undefined，
 * SQLite 拒绑）；`qNum` 是「缺省即 undefined」查询参数语义。四个以上子模块共用 ⇒ 一份。
 */
import type { FastifyReply } from 'fastify';
import type { createBlobStore, openUserStore, UserDataStore } from '@yuedu/core';
import type { createCacheStore } from '../../cache-store';

export type ImportInputResult =
  | { ok: true; text: string; note?: string }
  | { ok: false; error: string; navCandidates?: string[] };

export interface UserDataRoutesDeps {
  dataDir: string;
  blobStore: ReturnType<typeof createBlobStore>;
  userStoreReady: ReturnType<typeof openUserStore>;
  /** 取用户数据存储；不可用时回 503 并返回 null（唯一实现在 `app.ts`，含降级响应头） */
  userStoreOr503(reply: FastifyReply): Promise<UserDataStore | null>;
  cacheStore: ReturnType<typeof createCacheStore>;
  /** 导入输入解析（粘贴 / 远程 URL，含 TVBox 多仓展开）——`app.ts` 的唯一实现 */
  resolveImportInput(
    body: { text?: string; url?: string } | undefined,
    onProgress?: (p: { fetched: number; declared: number; depth: number }) => void,
  ): Promise<ImportInputResult>;
}

/** 去掉值为 `undefined` 的键：否则会把契约默认值覆盖成 undefined（SQLite 不接受 undefined 绑定） */
export function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}

/** 查询参数里的数字（位掩码/分页用同一种"缺省即 undefined"语义） */
export function qNum(v: string | undefined): number | undefined {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
