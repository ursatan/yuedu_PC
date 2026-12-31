/**
 * `#1067` **书源体检的全局状态**（跨页面常驻）。
 *
 * ## 为什么从源管理页搬出来
 * 旧实现把体检任务放在 `SourceManagerView` 的组件状态里：`onBeforeUnmount` 一停轮询，
 * 用户切到书院/书架再回来，页面**什么都不记得** —— 于是只能再点一次「🩺 体检」，
 * 而那是一次**全新的抽样**（服务端按质量分重新选 20 个），看起来像「体检总是从头开始」。
 *
 * 现在：任务 id 记进 `sessionStorage`、轮询由本 store 持有（不挂在任何页面上），
 * 切页面/刷新都会 `resume()` 接回同一条任务；服务端本来就跑在批处理子进程里，
 * 主进程只做外呼与落库 ⇒ 浏览其它页面不受影响。
 *
 * ## 状态机
 * `idle → queued → running → done | cancelled | error`（后三者保留 `summary` 供 HUD 显示 2s）
 */
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';

import {
  startHealthCheck, getHealthJob, cancelHealthJob,
  type HealthJob, type HealthCheckOpts,
} from '../api';
import { useSourcesStore } from './sources';

/** `sessionStorage` 键：只记 jobId（不记结果 —— 结果永远以服务端为准，避免两份真相） */
const JOB_KEY = 'yuedu.health.job';
/** `#1068` 最小化状态单独记（用户切页面回来时，贴着底边的小胶囊不该突然展开挡住内容） */
const MINI_KEY = 'yuedu.health.mini';
/** 轮询间隔（ms）：服务端逐条落结果，700ms 足够跟手又不打爆主进程 */
const POLL_MS = 700;
/** 结束后 HUD 停留时长：用户口径「显示统计信息，2s 渐隐」 */
export const HEALTH_HUD_FADE_MS = 2000;

export interface HealthSummary {
  total: number;
  ok: number;
  slow: number;
  degraded: number;
  broken: number;
  dead: number;
  elapsedMs: number;
  /** 任务最终状态（`cancelled` 时统计只覆盖已完成的那部分） */
  state: HealthJob['state'];
}

export const useHealthStore = defineStore('health', () => {
  /** 当前/最近一条任务（`done` 后仍保留，供 HUD 显示统计） */
  const job = ref<HealthJob | null>(null);
  /** 是否正在跑（`queued` 也算 —— 排队时 UI 也要告诉用户「已提交，等前一个任务」） */
  const running = computed(() => job.value?.state === 'queued' || job.value?.state === 'running');
  /** 结束统计（非空 ⇒ HUD 显示统计而不是进度） */
  const summary = ref<HealthSummary | null>(null);
  /** HUD 是否可见（结束 2s 后由本 store 关掉） */
  const visible = ref(false);
  /** 已点「中止」、等服务端回执（实测回执约 1.5s ⇒ HUD 要立刻改口，别继续写「等待首个条目」） */
  const cancelling = ref(false);
  /**
   * `#1068` 是否最小化（贴底小胶囊）。**不是关闭**：关闭后没有入口再唤出（用户实测踩过），
   * 所以按钮语义改成「最小化 ↔ 恢复」，且状态跨页面/刷新保留。
   */
  const minimized = ref(readMini());

  /** 轮询代次：新任务 / 中止 / 丢弃自增，旧循环自行退出（同一个坑见旧实现注释） */
  let seq = 0;
  let fadeTimer = 0;

  function remember(id: string): void {
    try { sessionStorage.setItem(JOB_KEY, id); } catch { /* 隐私模式：仅失去跨刷新恢复 */ }
  }
  function forget(): void {
    try { sessionStorage.removeItem(JOB_KEY); } catch { /* 同上 */ }
  }
  /** `#1068` 读最小化状态（`sessionStorage` 不可用时按「展开」处理） */
  function readMini(): boolean {
    try { return sessionStorage.getItem(MINI_KEY) === '1'; } catch { return false; }
  }
  function writeMini(v: boolean): void {
    try { sessionStorage.setItem(MINI_KEY, v ? '1' : '0'); } catch { /* 隐私模式：仅失去记忆 */ }
  }

  /** 统计五态分布（已完成的条目；中止时就是「已完成的那部分」） */
  function summarize(j: HealthJob): HealthSummary {
    const s: HealthSummary = {
      total: j.total, ok: 0, slow: 0, degraded: 0, broken: 0, dead: 0,
      elapsedMs: j.elapsedMs, state: j.state,
    };
    for (const it of j.results) {
      const st = it.health.state;
      if (st === 'ok' || st === 'slow' || st === 'degraded' || st === 'broken' || st === 'dead') s[st] += 1;
    }
    return s;
  }

  /** 结束时收尾：算统计 → 刷新源列表质量列 → 2s 后渐隐 */
  function finish(j: HealthJob): void {
    summary.value = summarize(j);
    // 质量分/五态已经落库，刷新一次让源列表跟上（失败静默：HUD 已经给出了结论）
    void useSourcesStore().loadMeta(true).catch(() => undefined);
    forget();
    window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => { visible.value = false; }, HEALTH_HUD_FADE_MS);
  }

  async function poll(id: string, my: number): Promise<void> {
    while (my === seq) {
      let j: HealthJob;
      try {
        j = await getHealthJob(id);
      } catch {
        // 404（服务端重启 / 任务被清理）⇒ 无主任务，静默收摊，不留一个永远转圈的 HUD
        if (my === seq) { seq += 1; forget(); job.value = null; visible.value = false; }
        return;
      }
      if (my !== seq) return;
      job.value = j;
      if (j.state !== 'queued' && j.state !== 'running') { finish(j); return; }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  /**
   * 启动体检。`opts.ids` 有值 ⇒ 只查这些源（「体检（选中 N）」）；
   * 否则服务端按有效质量分升序取 `limit` 个（差的先查，`dead` 未过期不参与）。
   */
  async function start(opts: HealthCheckOpts = {}): Promise<void> {
    if (running.value) return;
    window.clearTimeout(fadeTimer);
    summary.value = null;
    if (minimized.value) { minimized.value = false; writeMini(false); } // 新任务 ⇒ 展开给用户看进度
    const my = ++seq;
    try {
      const r = await startHealthCheck(opts);
      remember(r.jobId);
      visible.value = true;
      job.value = { id: r.jobId, state: 'queued', total: r.total, done: 0, elapsedMs: 0, results: [] };
      if (!r.total) { finish(job.value); return; }
      void poll(r.jobId, my);
    } catch (e) {
      visible.value = true;
      summary.value = null;
      job.value = {
        id: '', state: 'error', total: 0, done: 0, elapsedMs: 0, results: [],
        error: String(e instanceof Error ? e.message : e),
      };
      window.clearTimeout(fadeTimer);
      fadeTimer = window.setTimeout(() => { visible.value = false; }, HEALTH_HUD_FADE_MS * 2);
    }
  }

  /**
   * 接回上一条任务（页面挂载时调一次）。
   *
   * 三种情形都要收敛：① 还在跑 ⇒ 接着轮询；② 已结束 ⇒ 只补一次统计并渐隐；③ 404 ⇒ 清键。
   * 已经在跑（`running`）时不重复接管，避免两个轮询循环同时写 `job`。
   */
  async function resume(): Promise<void> {
    if (running.value) return;
    let id = '';
    try { id = sessionStorage.getItem(JOB_KEY) ?? ''; } catch { id = ''; }
    if (!id) return;
    const my = ++seq;
    try {
      const j = await getHealthJob(id);
      if (my !== seq) return;
      job.value = j;
      visible.value = true;
      if (j.state === 'queued' || j.state === 'running') void poll(id, my);
      else finish(j);
    } catch {
      forget();
    }
  }

  /** 中止：服务端不再取新条目、在途请求立即停，**已完成条目保留** */
  async function cancel(): Promise<void> {
    const cur = job.value;
    if (!cur || !running.value) return;
    cancelling.value = true;
    try {
      const j = await cancelHealthJob(cur.id);
      job.value = j;
      finish(j);
    } catch {
      // 中止失败就让它继续跑（服务端可能已经结束）—— 下一轮轮询自然会收尾
    } finally {
      cancelling.value = false;
    }
  }

  /**
   * `#1068` 最小化 / 恢复（替代旧「关闭」）。
   * 最小化只是收成贴底小胶囊，**任务照跑、进度照更**；再点胶囊即恢复整条。
   */
  function minimize(): void {
    minimized.value = true;
    writeMini(true);
  }
  function restore(): void {
    minimized.value = false;
    writeMini(false);
  }

  return { job, running, summary, visible, cancelling, minimized, start, resume, cancel, minimize, restore };
});
