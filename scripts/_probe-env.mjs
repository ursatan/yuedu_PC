/**
 * 探针公共环境：**临时数据目录**。
 *
 * ## 为什么要有这个文件（`#295` 实测）
 * 本机（Windows）在**仓库 `tmp/` 下新建 SQLite 库**时，服务端会**永久卡死在**
 * `packages/core/src/user-store/sqlite.ts` 的 `migrate()` 第一句 `PRAGMA user_version`
 * （V8 inspector `Debugger.pause` 抓到的栈；事件循环被同步阻塞 ⇒ 连 `app.listen`
 * 都不返回，日志停在「已加载源」那一行）。同一个 bundle、同样的参数，把数据目录换到
 * `%TEMP%` 后 **3 秒内 listening**。
 *
 * 后果：所有把数据目录写在 `path.resolve('tmp/probe-XXX-…')` 的探针**根本起不来**，
 * 报「实例没起来」，而日志里没有任何错误 —— 看起来像探针逻辑坏了，其实一行代码都没跑到。
 * 28 个探针都是这个写法（2026-10-05 一次回归里 4 个全挂，才定位到这里）。
 *
 * ⇒ 统一改走本函数：默认**系统临时目录**，需要保留现场时设 `PROBE_TMP_ROOT` 环境变量。
 *
 * ⚠️ 既有语料 `data/yuedu.db` 是**早就建好**的，不受影响（用户的 3000 服务正常）——
 *    只有「新建库」这条路会卡。
 */
import os from 'node:os';
import path from 'node:path';

/** 生成一个探针专用的临时数据目录路径（**只算路径，不建目录**） */
export function probeTmp(tag) {
  const root = process.env.PROBE_TMP_ROOT || os.tmpdir();
  return path.join(root, String(tag) + '-' + String(Date.now() % 100000));
}
