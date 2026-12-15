/**
 * 用户数据路由簇（批4 C4-6 从 `app.ts` 原样搬移；Task5 二次拆分：本文件改为纯装配）。
 *
 * 覆盖：
 *  · `/api/user/*` —— 书架 / 删除墓碑 / 封面 / 章节 / 书签 / 高亮 / 书摘 / 搜索历史 /
 *    替换规则 / 高亮规则 / 字典规则 / 分组 / 阅读记录 / 阅读会话 / 统计 / 偏好 / 缓存 / 快照
 *  · `/api/blobs/:key` —— 二进制（封面）读写
 *  · `/api/local-books/*` —— 本地书导入（含归档批量导入）/ 正文 / 资产 / 文件
 *
 * 搬移纪律（与前几簇同）：**逐字搬移** —— 判据、状态码、错误码、文案、注释全部保留。
 * 尤其这几处容易「顺手改坏」，一律原样：
 *  · `bookUrl` 含 `/ : ?`，标识只走 query/body，**不做**路径参数；
 *  · 写端点接受不完整对象，缺字段一律用契约层 `emptyXxx()` 补默认值（不在端点里手写字面量）；
 *  · `stripUndefined()` 必须先剔 `undefined` 再落库（否则契约默认值被覆盖成 undefined，SQLite 拒绑）；
 *  · 降低级标记仍走响应头 `x-yuedu-user-store-degraded`（`userStoreOr503` 由 `app.ts` 注入）。
 *
 * 为什么两个注册函数：`/api/user/_health` 与后面的用户数据路由之间，夹着**留在 `app.ts`** 的
 * `#210` 运维块（`CRASH_LOG_DIR` / `shelfUpdater`，system 簇与被 `app.ts` 尾部共同使用）。
 * 为了 `printRoutes()` 顺序逐字不变，两段各自在原位置注册。
 *
 * Task5 二次拆分（按原注册段切口，不按行数硬切）：
 *  · `user/shared.ts`       —— 依赖类型 + `stripUndefined` / `qNum`
 *  · `user/health.ts`       —— `/_health`
 *  · `user/books.ts`        —— 书架 / 封面 / 分组（三段位置不相邻 ⇒ 三个注册函数）
 *  · `user/blobs.ts`        —— `/api/blobs/:key`
 *  · `user/progress.ts`     —— 进度 / 目录 / 阅读统计（两段位置不相邻 ⇒ 两个注册函数）
 *  · `user/marks.ts`        —— 书签 / 高亮笔记 / 书内备注
 *  · `user/rules.ts`        —— 搜索历史 / 净化规则 / 高亮规则 / 字典规则
 *  · `user/local-books.ts`  —— 本地书导入 / 正文 / 资产 / 文件
 *  · `user/prefs.ts`        —— 偏好 / KV 缓存 / 快照
 *
 * ⚠️ `app.printRoutes()` 对**注册顺序敏感**：`registerUserData()` 里的调用顺序必须与拆分前
 * 各端点的注册顺序逐一对应，不许调换。
 */
import type { FastifyInstance } from 'fastify';
import type { UserDataRoutesDeps } from './user/shared';
import { registerUserHealthRoutes } from './user/health';
import { registerBooksRoutes, registerBooksBatchRoutes, registerGroupsRoutes } from './user/books';
import { registerBlobsRoutes } from './user/blobs';
import { registerProgressRoutes, registerReadStatsRoutes } from './user/progress';
import { registerMarksRoutes } from './user/marks';
import { registerRulesRoutes } from './user/rules';
import { registerLocalBooksRoutes } from './user/local-books';
import { registerPrefsRoutes } from './user/prefs';

export type { ImportInputResult, UserDataRoutesDeps } from './user/shared';

export interface UserDataRoutesHandle {
  /** `/api/user/_health`（原注册位置） */
  registerUserHealth(): void;
  /** `/api/user/* · /api/blobs/* · /api/local-books/*`（原注册位置：`#210` 运维块之后） */
  registerUserData(): void;
}

export function createUserDataRoutes(app: FastifyInstance, deps: UserDataRoutesDeps): UserDataRoutesHandle {
  return {
    registerUserHealth(): void {
      registerUserHealthRoutes(app, deps);
    },
    registerUserData(): void {
      registerBooksRoutes(app, deps);
      registerBlobsRoutes(app, deps);
      registerBooksBatchRoutes(app, deps);
      registerProgressRoutes(app, deps);
      registerMarksRoutes(app, deps);
      registerRulesRoutes(app, deps);
      registerLocalBooksRoutes(app, deps);
      registerGroupsRoutes(app, deps);
      registerReadStatsRoutes(app, deps);
      registerPrefsRoutes(app, deps);
    },
  };
}
