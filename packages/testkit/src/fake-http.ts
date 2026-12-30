/**
 * 假 HTTP（R39 的 8 条用例用的手法抽出来复用）。
 *
 * 用法：
 * ```ts
 * const http = fakeHttp([{ match: /booksource/, status: 200, body: '{"ok":1}' }]);
 * const ctx = createEngineCtx({ http });
 * ```
 * 未命中的请求**不抛错**，而是返回 404 并把 URL 记进 `http.seen` —— 让「少配一条路由」表现为断言失败，
 * 而不是测试直接崩掉。
 */
import type { EngineContext } from '@yuedu/core/contract';

export interface FakeRoute {
  /** 命中条件：字符串包含或正则 */
  match: string | RegExp;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}

export interface FakeHttp {
  request: NonNullable<EngineContext['http']>['request'];
  /** 依次记录所有被请求的 URL（断言「发了什么」用） */
  seen: string[];
}

export function fakeHttp(routes: FakeRoute[] = []): FakeHttp {
  const seen: string[] = [];
  const request = async (url: string) => {
    seen.push(url);
    const hit = routes.find((r) => (typeof r.match === 'string' ? url.includes(r.match) : r.match.test(url)));
    if (!hit) return { status: 404, headers: {}, body: '' };
    return { status: hit.status ?? 200, headers: hit.headers ?? {}, body: hit.body ?? '' };
  };
  return { request, seen } as FakeHttp;
}
