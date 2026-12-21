<script setup lang="ts">
/**
 * `#1068` **书源体检 HUD（单行 ticker 版）**。
 *
 * 用户 2026-12-13 反馈：上一版把完成条目**堆成一个 33vh 的列表**，压住了书院书籍网格
 * （红框区域「严重影响浏览」）。改为：
 *  · **固定单行高**（~38px），只显示**刚完成的那一条**，与「🩺 书源体检 19/20 · 122s」同一行；
 *  · 新条目**滚动进入**、旧条目直接不显示（`<Transition mode="out-in">` 竖向滚）；
 *  · 平时**半透明**、鼠标移入变不透明；
 *  · 结束显示统计，2s 后整块淡出；
 *  · 右上按钮由「关闭」改成**最小化**：贴底线缩成小胶囊，点一下恢复（关闭后再也唤不回来，用户实测过）。
 *
 * 任务状态全在 `stores/health.ts`（切页面/刷新都不丢），本组件只渲染。
 */
import { computed } from 'vue';

import { useHealthStore } from '../stores/health';
import { useSourcesStore } from '../stores/sources';
// `#948` 失败原因分类（网络/规则/选择器/未配置/站点）：从旧体检面板搬来，HUD 上继续显示
import { classifyHealthFailure } from '../utils/source-health-class';

const hs = useHealthStore();
const st = useSourcesStore();

const HEALTH_STATE_LABELS: Record<string, string> = {
  ok: '正常', slow: '较慢', degraded: '部分可用', broken: '失效', dead: '死亡',
};
const label = (state?: string): string => (state ? HEALTH_STATE_LABELS[state] ?? state : '—');

const job = computed(() => hs.job);
const summary = computed(() => hs.summary);
/** 用时：服务端每次轮询都给 `elapsedMs`（运行中 = now - startedAt），不必本地再计时 */
const secs = computed(() => Math.round((job.value?.elapsedMs ?? 0) / 1000));

/** **只取最后一条**：单行 ticker 的口径（列表会撑高、压住页面，用户已否掉） */
const latest = computed(() => {
  const rs = job.value?.results ?? [];
  return rs.length ? rs[rs.length - 1]! : null;
});

function nameOf(id: string): string {
  return st.sources.find((x) => x.id === id)?.name?.trim() || id;
}
/** `#948` 失败原因分类（网络/规则/选择器…），`ok`/`slow` 不挂标签 */
function failTag(h: { state?: string; message?: string } | null): { label: string; tone: string } | null {
  if (!h || h.state === 'ok' || h.state === 'slow') return null;
  return classifyHealthFailure(h.message, false);
}
/** 统计行（0 的不显示，读起来不吵） */
const summaryText = computed(() => {
  const s = summary.value;
  if (!s) return '';
  const parts: string[] = [];
  if (s.ok) parts.push(`正常 ${s.ok}`);
  if (s.slow) parts.push(`较慢 ${s.slow}`);
  if (s.degraded) parts.push(`部分可用 ${s.degraded}`);
  if (s.broken) parts.push(`失效 ${s.broken}`);
  if (s.dead) parts.push(`死亡 ${s.dead}`);
  parts.push(`用时 ${Math.round(s.elapsedMs / 1000)}s`);
  return parts.join(' · ');
});
</script>

<template>
  <Transition name="hud-fade">
    <div
      v-if="hs.visible && job" class="health-hud"
      :class="{ 'is-mini': hs.minimized, 'is-done': !hs.running }"
      role="status" aria-live="polite"
    >
      <!-- 最小化态：贴底小胶囊，点一下恢复（比「关闭后无法唤出」可靠） -->
      <button v-if="hs.minimized" class="hud-pill" title="点击展开体检面板" @click="hs.restore()">
        <span v-if="hs.running" class="hud-spin" aria-hidden="true"></span>
        <span v-else aria-hidden="true">✓</span>
        🩺 {{ job.done }}/{{ job.total }}<span class="hud-dim"> · {{ secs }}s</span>
      </button>

      <!-- 展开态：**一行**，最新条目与进度同一行，不再长高 -->
      <div v-else class="hud-bar">
        <span v-if="hs.running" class="hud-spin" aria-hidden="true"></span>
        <b class="hud-title">🩺 书源体检</b>
        <span class="hud-num">{{ job.done }}/{{ job.total }}</span>
        <span class="hud-dim">· {{ secs }}s</span>

        <template v-if="hs.running">
          <span v-if="hs.cancelling" class="hud-dim">正在中止…</span>
          <span v-else-if="job.state === 'queued'" class="hud-dim">排队中（前面有批量校验在跑）</span>
          <span v-else-if="!job.done" class="hud-dim">等待首个条目完成…</span>
          <!-- 刚完成的一条：滚动替换（新的进、旧的不显示），永远只有一行 -->
          <span class="hud-latest">
            <Transition name="hud-tick" mode="out-in">
              <span v-if="latest" :key="latest.id" class="hud-item">
                <span class="hud-badge" :class="'h-' + latest.health.state">{{ label(latest.health.state) }}</span>
                <b class="hud-quality">{{ latest.health.quality }}</b>
                <span class="hud-name" :title="latest.id">{{ nameOf(latest.id) }}</span>
                <span
                  v-if="failTag(latest.health)" class="hud-tag"
                  :class="'ft-' + failTag(latest.health)!.tone" :title="latest.health.message"
                >{{ failTag(latest.health)!.label }}</span>
                <!-- `#1064` 能力缺口；落在取数路径时标橙 -->
                <span
                  v-if="latest.health.javaGaps" class="hud-gaps"
                  :class="{ rule: latest.health.javaGaps.ruleFields.length > 0 }"
                  :title="latest.health.javaGaps.methods.map((m) => 'java.' + m).join(' / ')"
                >🧩 {{ latest.health.javaGaps.findings }}</span>
                <span class="hud-msg" :title="latest.health.message">{{ latest.health.message }}</span>
              </span>
            </Transition>
          </span>
        </template>
        <!-- 结束：统计占掉整行（但仍然是一行） -->
        <template v-else-if="summary">
          <span class="hud-sum">{{ summary.state === 'cancelled' ? '已中止' : summary.state === 'error' ? '出错' : '结束' }}</span>
          <span class="hud-sum-text">{{ summaryText }}</span>
        </template>
        <template v-else>
          <span class="hud-msg" :title="job.error">{{ job.error || '已结束' }}</span>
        </template>

        <span class="hud-gap"></span>
        <button
          v-if="hs.running" class="btn mini" :disabled="hs.cancelling"
          title="保留已完成" @click="hs.cancel()"
        >中止</button>
        <button class="hud-min" title="最小化到屏幕底部（点一下恢复）" @click="hs.minimize()">—</button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/**
 * 居中底部常显，**单行**（高度由内容撑到 ~38px，绝不随条目数变高）。
 * 半透明靠 `::before` 画底色：主题色变量是十六进制，直接 `opacity` 会连文字一起淡掉。
 * z-index 1200：高于阅读浮层（1000），低于阅读浮层里的对话框（1300+）。
 */
.health-hud {
  position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%);
  z-index: 1200; width: min(860px, calc(100vw - 24px));
  border: 1px solid var(--border-strong); border-radius: 10px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, .28);
  overflow: hidden;
}
.health-hud::before {
  content: ''; position: absolute; inset: 0; background: var(--bg-3);
  opacity: .78; transition: opacity var(--dur-2) ease; pointer-events: none;
}
/* 鼠标移入 ⇒ 不透明（要读文字时看得清）*/
.health-hud:hover::before { opacity: 1; }
/* 最小化：贴住底边（不再有 16px 间距），只剩一枚小胶囊 */
.health-hud.is-mini { bottom: 0; width: auto; border-bottom-left-radius: 0; border-bottom-right-radius: 0; border-bottom: 0; }
.hud-pill {
  position: relative; display: flex; align-items: center; gap: 6px;
  padding: 6px 14px; border: 0; background: none; color: var(--text-0);
  font-size: 12px; cursor: pointer;
}
.hud-pill:hover { color: var(--acc); }
/* 展开态那一行 */
.hud-bar {
  position: relative; display: flex; align-items: center; gap: 8px;
  height: 38px; padding: 0 10px 0 12px; font-size: 12.5px; white-space: nowrap;
}
.hud-title { flex: none; }
.hud-num { flex: none; font-variant-numeric: tabular-nums; font-weight: 700; color: var(--text-0); }
.hud-dim { flex: none; color: var(--muted); font-size: 11.5px; }
.hud-gap { flex: 1 1 auto; min-width: 8px; }
/* 最新条目：单行 + 省略；内部滚动替换 */
.hud-latest { flex: 1 1 auto; min-width: 0; height: 20px; overflow: hidden; }
.hud-item { display: flex; align-items: center; gap: 6px; height: 20px; min-width: 0; }
.hud-badge { flex: none; padding: 1px 6px; border-radius: 8px; font-size: 11px; line-height: 16px; background: var(--bg-soft); color: var(--muted); }
.hud-badge.h-ok { background: rgba(74, 222, 128, .16); color: var(--green); }
.hud-badge.h-slow { background: rgba(255, 193, 7, .16); color: #ffc107; }
.hud-badge.h-degraded { background: rgba(255, 152, 0, .16); color: #ffa726; }
.hud-badge.h-broken { background: rgba(239, 83, 80, .16); color: #ef5350; }
.hud-badge.h-dead { background: rgba(120, 120, 120, .2); color: var(--muted); }
.hud-quality { flex: none; color: var(--text-0); }
.hud-name { flex: none; max-width: 32%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-0); }
.hud-msg { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 11.5px; }
/* 失败原因分类（`#948`）与能力缺口（`#1064`） */
.hud-tag, .hud-gaps { flex: none; padding: 1px 6px; border-radius: 8px; font-size: 11px; line-height: 16px; }
.hud-tag.ft-warn { background: rgba(255, 193, 7, .14); color: #ffc107; }
.hud-tag.ft-err { background: rgba(239, 83, 80, .14); color: #ef5350; }
.hud-tag.ft-info { background: rgba(79, 195, 247, .14); color: #4fc3f7; }
.hud-tag.ft-muted { background: var(--bg-soft); color: var(--muted); }
.hud-gaps { background: var(--bg-soft); color: var(--muted); cursor: help; }
.hud-gaps.rule { background: rgba(255, 152, 0, .16); color: #ffa726; }
/* 结束统计（同样只占一行） */
.hud-sum { flex: none; font-weight: 700; }
.hud-sum-text { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--muted); font-size: 11.5px; }
.hud-min { flex: none; border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 14px; line-height: 1; padding: 2px 6px; }
.hud-min:hover { color: var(--text-0); }
/* 运行中的小转圈（纯 CSS） */
.hud-spin {
  flex: none; width: 11px; height: 11px; border-radius: 50%;
  border: 2px solid var(--border-strong); border-top-color: var(--acc);
  animation: hud-spin .9s linear infinite;
}
@keyframes hud-spin { to { transform: rotate(360deg); } }
/* 最新条目替换：旧的向上滑出，新的从下滑入（竖向 ticker） */
.hud-tick-enter-from { opacity: 0; transform: translateY(14px); }
.hud-tick-enter-active { transition: opacity var(--dur-2) ease, transform var(--dur-2) ease; }
.hud-tick-leave-to { opacity: 0; transform: translateY(-14px); }
.hud-tick-leave-active { transition: opacity var(--dur-2) ease, transform var(--dur-2) ease; }
/* 整块淡出（结束后 2s 由 store 置 visible=false，这里给出过程） */
.hud-fade-leave-to { opacity: 0; transform: translateX(-50%) translateY(8px); }
.hud-fade-leave-active { transition: opacity var(--dur-3) ease, transform var(--dur-3) ease; }
</style>
