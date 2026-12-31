/**
 * 进程退出收尾的**顺序契约**（原 `apps/server/src/app.ts` `dispose()` 的函数体，逐行搬移）。
 *
 * ## 为什么单独一个文件
 * 收尾顺序本身就是契约，而这个顺序**没有**被任何用例锁过：原来它埋在 3,700 行的 `app.ts` 里，
 * 只能靠人眼看。抽成「依赖注入的步骤列表」后，`__tests__/app-dispose.test.ts` 可以用假实现
 * 把顺序、异常吞并范围、以及「关库必须在清 PID 之前」逐条钉死（不必起真服务）。
 *
 * ## R5 Task 2：顺序从「人肉排的 7 行」变成**表**
 * 原来 `runDispose()` 是 7 行硬编码调用 + 前 3 行各包一层 `try`。加/删一步要**同时**改两处
 * （调用行 + 是否吞异常），漏改一处就是「新步骤永远不跑」或「该暴露的错误被吞掉」。
 * 现在顺序、吞并策略、日志文案都在 `DISPOSE_STEPS` 一张表里，`runDispose()` 只负责按表遍历。
 * 表内容由 `__tests__/app-dispose.test.ts` 断言（含「表里的 name 恰好覆盖 `DisposeSteps` 全部键」，
 * 以后往接口里加一步却忘了加表项，类型 + 用例会一起报）。
 *
 * ## 顺序与理由（与拆分前逐行一致）
 * 1. KV flush —— `#757` E：300ms 防抖窗口里在飞的源变量 / 登录信息 / 章节缓存必须先落；
 * 2. 源库 flush —— 同一条纪律（源覆盖层 `#507`）；
 * 3. 关远程浏览器会话；
 * 3b.（R122b）释放 JS 沙箱 worker 池 —— `worker.unref()` 挡不住「交换过消息后留下的 ref
 *    MessagePort」，不显式收就会让进程不退出（`node:test` 整包挂住，见 `JsSandboxPool.dispose`）；
 * 4. **同步**关用户数据存储（`closeSync`，不能再是 `void close()`：见 `user-store-slot.ts`）；
 * 5. **同步**关源库连接（`SourceDb.close()`）—— 源库与用户存储是**两个**句柄，都开在同一个
 *    `<data>/yuedu.db` 上；只 flush 不 close ⇒ Windows 上库文件删不掉（EBUSY，实测等 10s 仍失败）；
 * 6. blob 索引落盘；
 * 7. 清 PID 文件 —— **必须在关库之后**：PID 文件消失 = 「这个进程不再占着数据目录」，
 *    提前删掉会让另一个实例立刻起来抢同一个 `yuedu.db`（Windows 上就是 SQLITE_BUSY）。
 *
 * ⚠️ 异常吞并范围也保持原样：前 3 步各自 `try/catch` 并打日志（一步失败不能拦后面的 flush），
 * 后 4 步**不**包 `try`（它们的实现自己保证不抛：`closeSync` / `SourceDb.close()` 幂等、
 * `clearPidFile` 内部吞错）。
 */

export interface DisposeSteps {
  flushKv(): void;
  flushSources(): void;
  closeSessions(): void;
  disposeSandbox(): void;
  closeUserStore(): void;
  closeSourceStore(): void;
  closeBlobs(): void;
  clearPidFile(): void;
}

/** 步骤名 = `DisposeSteps` 的方法名（唯一来源，避免两处漂移） */
export type DisposeStepName = keyof DisposeSteps;

/** 一步收尾的定义 */
export interface DisposeStepDef {
  /** 要调用的步骤（必须同时是 `DisposeSteps` 的键 —— 写错名字过不了类型检查） */
  readonly name: DisposeStepName;
  /**
   * 该步抛错时是否**吞掉并打日志**、继续跑后面的步骤。
   * · `true`（前 3 步）：flush / 关会话失败不能拦住后面的 flush —— 退出路径不能半途而废；
   * · `false`（后 4 步）：实现自己保证不抛；真抛了要暴露出来，而不是静默留个半关的句柄。
   */
  readonly swallow: boolean;
  /** `swallow: true` 时的日志文案（**与拆分前逐字一致**：用户按这句搜日志） */
  readonly logLabel?: string;
}

/**
 * 收尾的**顺序表**。数组顺序 = 执行顺序，改顺序就改这里（并同步 `__tests__/app-dispose.test.ts`）。
 */
export const DISPOSE_STEPS: readonly DisposeStepDef[] = [
  { name: 'flushKv', swallow: true, logLabel: 'KV flushSync 失败' },
  { name: 'flushSources', swallow: true, logLabel: '源库 flushSync 失败' },
  { name: 'closeSessions', swallow: true, logLabel: '远程浏览器清理失败' },
  // R122b：沙箱 worker 池必须显式收 —— 跑过一次 eval 之后 `worker.unref()` 再也挡不住
  // 那个 ref 的 MessagePort，进程会不退出（`node:test` 实测整包挂住）。放在关库之前：
  // 终止在飞求值后就不会再有 `source.setVariable` 之类的回写落到刚 flush 的库上。
  { name: 'disposeSandbox', swallow: true, logLabel: '沙箱 worker 池释放失败' },
  { name: 'closeUserStore', swallow: false },
  { name: 'closeSourceStore', swallow: false },
  { name: 'closeBlobs', swallow: false },
  { name: 'clearPidFile', swallow: false },
];

/** 按 `DISPOSE_STEPS` 执行收尾（顺序、吞并策略、日志全在表里） */
export function runDispose(steps: DisposeSteps): void {
  for (const step of DISPOSE_STEPS) {
    if (!step.swallow) {
      steps[step.name]();
      continue;
    }
    try {
      steps[step.name]();
    } catch (e) {
      console.error(`[yuedu] ${step.logLabel ?? step.name}：`, e);
    }
  }
}
