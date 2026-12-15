/**
 * 进程退出收尾的**顺序契约**（原 `apps/server/src/app.ts` `dispose()` 的函数体，逐行搬移）。
 *
 * ## 为什么单独一个文件
 * 收尾顺序本身就是契约，而这个顺序**没有**被任何用例锁过：原来它埋在 3,700 行的 `app.ts` 里，
 * 只能靠人眼看。抽成「依赖注入的步骤列表」后，`__tests__/app-dispose.test.ts` 可以用假实现
 * 把顺序、异常吞并范围、以及「关库必须在清 PID 之前」逐条钉死（不必起真服务）。
 *
 * ## 顺序与理由（与拆分前逐行一致）
 * 1. KV flush —— `#757` E：300ms 防抖窗口里在飞的源变量 / 登录信息 / 章节缓存必须先落；
 * 2. 源库 flush —— 同一条纪律（源覆盖层 `#507`）；
 * 3. 关远程浏览器会话；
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
  closeUserStore(): void;
  closeSourceStore(): void;
  closeBlobs(): void;
  clearPidFile(): void;
}

export function runDispose(steps: DisposeSteps): void {
  try { steps.flushKv(); } catch (e) { console.error('[yuedu] KV flushSync 失败：', e); }
  try { steps.flushSources(); } catch (e) { console.error('[yuedu] 源库 flushSync 失败：', e); }
  try { steps.closeSessions(); } catch (e) { console.error('[yuedu] 远程浏览器清理失败：', e); }
  steps.closeUserStore();
  steps.closeSourceStore();
  steps.closeBlobs();
  steps.clearPidFile();
}
