/**
 * `YUEDU_*` 环境变量名与相对默认值的**唯一出处**（R20 Task 3）。
 *
 * ## 收口口径（只做两件事，不改语义、不改默认值）
 *  · 同一变量名在**多处硬编码** ⇒ 收成这里的常量；
 *  · 同一变量**多处重复同一个默认值** ⇒ 收成这里的常量。
 *
 * ⚠️ **读取时机不变**：调用点仍是「用时读」`process.env[ENV.X]`，不在模块加载期做快照 ——
 *   单测里「先 set env、再调用函数」的行为与改前完全一致（本仓多处测试依赖这一点）。
 * ⚠️ 未收口的读取点见交付 REPORT 的变量表：`net/`、`sandbox/`、`apps/*`、`packages/facade`
 *   属本轮禁区，它们读同样的名字与判据，留作下一轮统一。
 */

export const ENV = {
  /** 数据根目录（未设时的相对默认值见 {@link DEFAULT_DATA_DIR}） */
  DATA_DIR: 'YUEDU_DATA_DIR',
  /** 规则/JS 详单调试输出（真值开关） */
  DEBUG_DETAIL: 'YUEDU_DEBUG_DETAIL',
  /** DOM 缓存命中 / 停用日志（真值开关） */
  DEBUG_DOM_CACHE: 'YUEDU_DEBUG_DOM_CACHE',
  /** JS 链式作用域（`=0` 关，缺省开） */
  JS_CHAINSCOPE: 'YUEDU_JS_CHAINSCOPE',
  /** Rhino 语法兼容层（`=0` 关，缺省开） */
  JS_RHINO_COMPAT: 'YUEDU_JS_RHINO_COMPAT',
  /** L1 求值路由到 worker（`=1` 开，缺省关） */
  L1_WORKER: 'YUEDU_L1_WORKER',
} as const;

/** `YUEDU_DATA_DIR` 未设时的相对默认值（core 内多处共用同一字面量 `data`） */
export const DEFAULT_DATA_DIR = 'data';
