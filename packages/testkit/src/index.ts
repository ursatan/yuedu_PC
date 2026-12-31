/**
 * `@yuedu/testkit` 公开面（R41）
 *
 * 存在理由：`packages/{core,engine-*}` 的测试里散着 78 份手写 `makeCtx`（5 种签名），
 * 构造的是同一个 `EngineContext`。它们不能反向依赖 `apps/server`，也不该把测试脚手架塞进
 * 对外产物包 `@yuedu/core` ⇒ 单开这个**私有包**（决策见 `docs/ref/decision-makeCtx-2026-12-21.md`）。
 *
 * 依赖方向：只允许 `core` / `engine-*` / `apps/server` 以 **devDependency** 引它；
 * 本包**不 import 任何运行时业务代码**（`@yuedu/core/contract` 仅 `import type`，编译期擦除）。
 */
export { createEngineCtx, memoryTraceSink, type CtxOverrides } from './ctx';
export { withTempDir, makeTempScript } from './temp';
export { fakeHttp, type FakeRoute } from './fake-http';
