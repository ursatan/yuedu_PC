/**
 * 启动阶段打点（R108 / F-02）。
 *
 * ## 为什么需要
 * R95 记过一个「冷启动 ttfb 2.2 s」，但**没有一处能说清这 2.2 s 花在谁身上**：
 * 桌面端是 21.8 MB 的单文件 bundle（`server-bundle.mjs`），`node` 解析它的时间、
 * 我们自己装配（源库 1000+ 条、渲染层、批处理子进程、listen）的时间、以及**用户库异步打开**
 * 是三种完全不同的东西，混成一个数字就只能靠猜。R108 实测拆开后（2015 源库副本、1058 条）：
 * V8 解析 ≈1.7 s（属打包层）、我们自己的装配 ≈1.1 s。
 *
 * ## 用法
 * ```bash
 * # 桌面端产物
 * $env:YUEDU_BOOT_TRACE='1'; node apps/desktop/server-bundle.mjs
 * # 开发态（tsx 的转译时间会一起算进第一段，看相对值即可）
 * $env:YUEDU_BOOT_TRACE='1'; pnpm --filter @yuedu/server dev
 * ```
 * **默认关闭**：不给用户日志加噪音，也不让 `console.log` 的同步写盘影响被度量的东西。
 *
 * ## 口径
 * `+Nms` = **自进程启动**（`process.uptime()`，含 node 自身启动与 bundle 解析）；
 * `ΔNms` = 距上一条打点。`Δ` 之和 = 整段启动，两种视角都要看：
 * 「首段很大」是打包问题，「某段 Δ 很大」才是服务端代码的问题。
 */
const ENABLED = process.env.YUEDU_BOOT_TRACE === '1';

let lastAt = 0;

/** 打一条阶段点（未开启时是空函数，零开销） */
export function bootMark(label: string): void {
  if (!ENABLED) return;
  const now = Math.round(process.uptime() * 1000);
  const delta = lastAt ? now - lastAt : now;
  lastAt = now;
  console.log(`[boot] +${String(now).padStart(5)}ms (Δ${String(delta).padStart(4)}ms) ${label}`);
}

/** trace 是否开启（调用方据此跳过只有打点才需要的昂贵计算） */
export const bootTraceEnabled = ENABLED;
