<script setup lang="ts">
/**
 * R59（B9 任务中心）：**一处看全「后台还在跑什么」**。
 *
 * 为什么需要：源体检（`stores/health.ts`）与下载队列（`stores/downloads.ts`）各有各的常显，
 * 但用户一旦离开那个页面就没有入口；设置页的「书架批量更新」更是只有回到设置才看得到。
 * 这里把它们折成同一列行（纯函数见 `utils/task-center.ts`），运行中的排前面，「查看」直达对应页面。
 *
 * 定位：右下角小胶囊（有任务才出现）→ 点开面板。**不是模态**：不挡操作、不抢焦点、Esc 只关面板。
 * 口径：只显示「能看见结论」的任务；一次都没跑过的体检/下载不占行（避免常驻空壳）。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useHealthStore } from '../stores/health';
import { useDownloadsStore } from '../stores/downloads';
import { useTasksStore } from '../stores/tasks';
import { buildTaskRows, downloadsRow, healthRow, percentOf, type TaskRow } from '../utils/task-center';

const router = useRouter();
const health = useHealthStore();
const downloads = useDownloadsStore();
const tasks = useTasksStore();

const open = ref(false);
/** 用户手动关掉的「派生行」（体检/下载）—— 下一次它们重新开始跑时会自动回来 */
const hidden = ref<string[]>([]);

/** 体检 → 行输入 */
const healthInput = computed(() => {
  const j = health.job;
  if (!j) return null;
  const done = j.results?.length ?? 0;
  const s = health.summary;
  return {
    state: j.state,
    done,
    total: j.total ?? 0,
    ...(s ? { summaryText: `正常 ${s.ok} · 慢 ${s.slow} · 坏 ${s.broken + s.dead}` } : {}),
    updatedAt: Date.now(),
  };
});

/** 下载 → 行输入（章节粒度算百分比，任务粒度写文案） */
const downloadsInput = computed(() => {
  const list = downloads.tasks ?? [];
  if (!list.length) return null;
  let active = 0;
  let queued = 0;
  let done = 0;
  let failed = 0;
  let chapterDone = 0;
  let chapterTotal = 0;
  for (const t of list) {
    if (t.state === 'running') active += 1;
    else if (t.state === 'queued') queued += 1;
    else if (t.state === 'done') done += 1;
    else if (t.state === 'error') failed += 1;
    chapterDone += t.done + t.failed + t.skipped;
    chapterTotal += t.total;
  }
  return { active, queued, done, failed, chapterDone, chapterTotal, updatedAt: Date.now() };
});

const rows = computed<TaskRow[]>(() => {
  const adhoc = tasks.items.map<TaskRow>((t) => ({
    id: t.id,
    title: t.title,
    detail: t.detail ?? '',
    percent: percentOf(t.done, t.total),
    status: t.status,
    ...(t.to ? { to: t.to } : {}),
    updatedAt: t.updatedAt,
  }));
  const all = buildTaskRows([healthRow(healthInput.value), downloadsRow(downloadsInput.value), ...adhoc]);
  return all.filter((r) => !hidden.value.includes(r.id));
});

const runningCount = computed(() => rows.value.filter((r) => r.status === 'running').length);
const finishedCount = computed(() => rows.value.filter((r) => r.status !== 'running').length);

/** 有任务才出胶囊；全部结束且面板收着时，胶囊显示完成数（用户能回来点掉） */
const visible = computed(() => rows.value.length > 0);

watch(
  () => rows.value.map((r) => `${r.id}:${r.status}`).join(','),
  (now) => {
    // 重新跑起来的行要「解隐」
    hidden.value = hidden.value.filter((id) => !now.includes(`${id}:running`));
  },
);

function toggle(): void {
  open.value = !open.value;
  if (open.value) hidden.value = [];
}

function closeRow(r: TaskRow): void {
  if (r.id === 'health' && r.cancelable) {
    void health.cancel();
    return;
  }
  // 派生行（体检/下载）不能删状态，只能在本面板里收起来；零散任务直接 dismiss
  if (r.id === 'health' || r.id === 'downloads') hidden.value = [...hidden.value, r.id];
  else tasks.dismiss(r.id);
}

function go(r: TaskRow): void {
  if (!r.to) return;
  void router.push(r.to);
  open.value = false;
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && open.value) {
    e.stopPropagation();
    open.value = false;
  }
}
watch(open, (v) => {
  if (typeof globalThis.addEventListener !== 'function') return;
  if (v) globalThis.addEventListener('keydown', onKey);
  else globalThis.removeEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  if (typeof globalThis.removeEventListener === 'function') globalThis.removeEventListener('keydown', onKey);
});

const STATUS_TEXT: Record<TaskRow['status'], string> = {
  running: '进行中',
  done: '已完成',
  failed: '有失败',
  cancelled: '已取消',
};
</script>

<template>
  <div v-if="visible" class="tc-root">
    <!-- 面板：非模态，右下角贴着胶囊上方 -->
    <section v-if="open" class="tc-panel card" role="dialog" aria-label="任务中心" data-tc-panel>
      <div class="tc-head">
        <b>任务中心</b>
        <span class="tc-sub">{{ runningCount }} 个进行中 · {{ finishedCount }} 个已结束</span>
        <button class="dlg-x" type="button" aria-label="关闭" title="关闭" data-tc-close @click="open = false">✕</button>
      </div>
      <ul class="tc-list">
        <li v-for="r in rows" :key="r.id" class="tc-row" :class="r.status" data-tc-row>
          <div class="tc-main">
            <div class="tc-title">
              <span class="tc-name">{{ r.title }}</span>
              <em class="tc-badge">{{ STATUS_TEXT[r.status] }}</em>
              <span v-if="r.percent !== null" class="tc-pct">{{ r.percent }}%</span>
            </div>
            <div v-if="r.detail" class="tc-detail">{{ r.detail }}</div>
            <div class="tc-bar">
              <i :class="{ indet: r.percent === null }" :style="r.percent === null ? undefined : { width: r.percent + '%' }"></i>
            </div>
          </div>
          <div class="tc-acts">
            <button v-if="r.to" class="btn sm ghost" type="button" @click="go(r)">查看</button>
            <button v-if="r.status === 'running' && r.cancelable" class="btn sm ghost" type="button" data-tc-cancel @click="closeRow(r)">中止</button>
            <button v-else-if="r.status !== 'running'" class="dlg-x" type="button" aria-label="收起" title="收起这条" @click="closeRow(r)">✕</button>
          </div>
        </li>
      </ul>
      <div v-if="!rows.length" class="tc-empty">暂无后台任务（体检、下载、书架更新会出现在这里）</div>
    </section>

    <button class="tc-pill" type="button" data-tc-trigger :aria-expanded="open" @click="toggle">
      <span class="tc-dot" :class="{ on: runningCount > 0 }"></span>
      任务<span v-if="runningCount" class="tc-n">{{ runningCount }}</span>
    </button>
  </div>
</template>

<style scoped>
.tc-root { position: fixed; right: 14px; bottom: 14px; z-index: 1450; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
.tc-pill {
  display: inline-flex; align-items: center; gap: 6px;
  height: var(--btn-h-2); padding: 0 12px; border-radius: 999px;
  background: var(--bg-1); color: var(--fg-secondary);
  border: 1px solid var(--border); box-shadow: var(--shadow, 0 6px 22px rgba(0, 0, 0, 0.35));
  font-size: 12px; font-family: var(--font); cursor: pointer;
  transition: color var(--dur-1), border-color var(--dur-1);
}
.tc-pill:hover { color: var(--fg-primary); border-color: var(--border-strong); }
.tc-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--fg-muted); }
.tc-dot.on { background: var(--green, #3fb950); }
.tc-n {
  font-style: normal; min-width: 16px; padding: 0 5px; border-radius: 999px;
  background: var(--brand-soft); color: var(--brand, #4f8cff); font-size: 11.5px; text-align: center;
}
.tc-panel { width: min(420px, 92vw); max-height: min(60vh, 520px); display: flex; flex-direction: column; overflow: hidden; }
.tc-head {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 6px 6px 14px; border-bottom: 1px solid var(--border); font-size: 15px;
}
.tc-head .dlg-x { margin-left: auto; }
.tc-sub { color: var(--fg-muted); font-size: 12px; }
.tc-list { list-style: none; margin: 0; padding: 6px; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
.tc-row { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 9px; background: var(--bg-2); }
.tc-row.failed { border: 1px solid rgba(248, 81, 73, 0.4); }
.tc-main { flex: 1; min-width: 0; }
.tc-title { display: flex; align-items: center; gap: 8px; }
.tc-name { font-size: 13px; font-weight: 600; color: var(--fg-primary); }
.tc-badge { font-style: normal; font-size: 11px; color: var(--fg-muted); }
.tc-row.running .tc-badge { color: var(--brand, #4f8cff); }
.tc-row.done .tc-badge { color: var(--green, #3fb950); }
.tc-row.failed .tc-badge { color: var(--red, #f85149); }
.tc-pct { margin-left: auto; font-size: 12px; color: var(--fg-secondary); font-variant-numeric: tabular-nums; }
.tc-detail { margin-top: 2px; font-size: 12px; color: var(--fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-bar { margin-top: 6px; height: 3px; border-radius: 999px; background: var(--bg-3); overflow: hidden; }
.tc-bar i { display: block; height: 100%; width: 0; background: var(--brand, #4f8cff); transition: width var(--dur-2); }
.tc-bar i.indet { width: 100%; opacity: 0.35; }
.tc-acts { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
.tc-empty { padding: 16px 14px; font-size: 12.5px; color: var(--fg-muted); }
</style>
