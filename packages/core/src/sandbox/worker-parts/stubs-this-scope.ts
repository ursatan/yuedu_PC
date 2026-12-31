/**
 * R72（D-13 第二档 S1.1）：`this` 作用域桩的**工厂版**（真 TS）。
 *
 * ## 为什么改成工厂
 * 模板里的 `const thisScope = { … }` 是「有闭包依赖（`rpc`）的常量」——继续整段切片只能靠
 * `declare` 借用模板顶层的 `rpc`，而 `declare` 只描述类型、不携带实现，一旦将来 `rpc`
 * 换名/换形态就会**静默错位**。工厂把依赖写成**必填参数**，缺一个就类型红。
 *
 * ## 为什么放在模块级只建一次
 * 这 6 个方法只用到 `rpc`，不碰 `ruleState` / `localVars` / `cookie` / `cache`（见模板里
 * 「命名空间常量外提」的实测依据：单次 eval 的固定开销主要在重建对象）⇒ 一次求值一份没有意义。
 *
 * ## 与宿主 L1 的同源约束
 * `selector/js.ts` 的 `makeThisScope` 是同一批方法的宿主版，**逐项一致**：多一个少一个都算漂移。
 * 改这里先看那边（两处不能合并成一份源码：一个是宿主直接执行，一个是被拼进 worker 文本）。
 */
import type { ThisScope, ThisScopeDeps } from './worker-types';

/** 由模板提供（函数声明提升 ⇒ 装配行写在哪里都能调用） */
function createWorkerThisScope(deps: ThisScopeDeps): ThisScope {
  const rpc = deps.rpc;
  return {
    M: (k) => rpc('javaVarGet', { k: String(k) }) || '',
    get: (k) => rpc('javaVarGet', { k: String(k) }) || '',
    /**
     * 与 L1 的 makeThisScope.put 同两形态（两面必须逐项一致）：
     *  · 单参 = 保存整份源变量（qyyuapi 系 jsLib 的 this.put(obj) 约定）
     *    —— 走 sourceCall 回宿主的 source 桩 setVariable，与 L1 同一落点；
     *    不能用 javaVarPut：那是「把 kv 并进源变量 JSON」，会把整份 JSON 再套一层
     *    （历史坏值形如 中括号object Object 中括号:undefined）。
     *  · 双参 = put(k, v)，保持原行为。
     */
    put: (k, v) => {
      if (v === undefined) {
        const t = typeof k === 'string' ? k : JSON.stringify(k);
        rpc('sourceCall', { m: 'setVariable', args: [t == null ? '' : t] });
        return k;
      }
      rpc('javaVarPut', { k: String(k), v: String(v) });
      return v;
    },
    setHeaders: () => undefined,
    encode: (s) => encodeURIComponent(String(s)),
    // Legado BaseSource.getHeaderMap()：jsLib 里常写 this.getHeaderMap() 取签名字段
    getHeaderMap: () => (rpc('getSourceHeaders', {}) || {}) as Record<string, unknown>,
  };
}

/**
 * 本文件里没有调用点（由模板的装配行调用）⇒ 用一条纯类型声明让 `noUnusedLocals` 认可，
 * **不发射任何代码**（产物里不会出现这一行）。
 */
declare const __yueduWorkerPartsSurfaceThisScope: readonly [typeof createWorkerThisScope];
