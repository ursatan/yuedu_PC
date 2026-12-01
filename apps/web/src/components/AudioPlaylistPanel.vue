<script setup lang="ts">
/**
 * 音乐播放列表（`#893m` 重做）。
 *
 * 标准态作为「盖满面板」的整层，小窗态作为「卡片内」的内嵌列表（`inline`）。
 * 配色不写死：读父级注入的 `--mp-fg / --mp-fg-soft / --mp-line / --mp-panel-solid /
 * --mp-accent / --mp-accent-soft`，缺省回落到全局暗色主题变量 —— 同一份组件
 * 既能贴在浅色播放页里，也能贴在小窗卡片的暗色气泡里。
 */
import { computed, watch } from 'vue';
import { useAudioStore } from '../stores/audio';
import AudioIcon from './AudioIcon.vue';

const props = defineProps<{ inline?: boolean }>();
const a = useAudioStore();

/** 离线缓存只对 Legado 音频源（`content` 解析）有意义，TVBox 音乐源不显示这些入口 */
const offlineEnabled = computed(() => a.book?.resolveMode !== 'play');
const dlActive = computed(
  () => Object.values(a.downloadJobs).filter((j) => j.status === 'queued' || j.status === 'running').length,
);
const dlDone = computed(() => a.tracks.filter((t) => a.isCachedTrack(t)).length);
const dlPending = computed(() => a.tracks.length - dlDone.value);

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 逐行状态：已缓存 / 排队中 / 进度 / 失败(带原因) / 已取消 / 流式不支持 */
const rows = computed(() =>
  a.tracks.map((t, i) => {
    const job = a.jobOf(t);
    const cached = a.isCachedTrack(t);
    const active = a.isActiveJob(job);
    const pct = a.downloadPct(job);
    let label = '';
    let tone = '';
    let title = '';
    if (offlineEnabled.value) {
      if (cached) {
        label = '已缓存';
        tone = 'ok';
        title = '已在本机（重新下载会跳过）';
      } else if (job) {
        if (job.status === 'queued') {
          label = '排队中';
          tone = 'run';
        } else if (job.status === 'running') {
          label = pct >= 0 ? `${pct}%` : '下载中';
          tone = 'run';
          title = job.totalBytes > 0 ? `${fmtBytes(job.bytes)} / ${fmtBytes(job.totalBytes)}` : '源未提供文件大小';
        } else if (job.status === 'done') {
          label = '已缓存';
          tone = 'ok';
        } else if (job.status === 'unsupported') {
          label = '流式不支持';
          tone = 'warn';
          title = '流式源不支持离线（m3u8 需要后续 HLS 打包）';
        } else if (job.status === 'error') {
          label = '失败';
          tone = 'bad';
          title = a.explainJobError(job);
        } else {
          label = '已取消';
          tone = 'warn';
        }
      }
    }
    return { t, i, job, cached, active, label, tone, title };
  }),
);

/** 点选切歌后**自动收起列表**（标准页整层 / 小窗内嵌都适用，不等用户手动关） */
function choose(i: number): void {
  a.listOpen = false;
  void a.playAt(i);
}

// 打开播放列表时补拉一次服务端任务（关掉界面再打开，也能看到「还在下/已下完/失败原因」）
watch(
  () => a.listOpen,
  (v) => {
    if (v && offlineEnabled.value) void a.refreshDownloadJobs();
  },
);
</script>

<template>
  <div class="apl" :class="{ inline: props.inline }">
    <div class="apl-head">
      <span class="apl-title">
        播放列表
        <em v-if="a.tracks.length">· {{ a.index + 1 }}/{{ a.tracks.length }}</em>
      </span>
      <span class="apl-spacer"></span>
      <button class="apl-x" title="关闭播放列表" @click="a.listOpen = false">
        <AudioIcon name="close" :size="16" />
      </button>
    </div>

    <div v-if="offlineEnabled" class="apl-offline">
      <span class="apl-off-t">
        离线到本机
        <template v-if="dlDone">· 已缓存 {{ dlDone }}/{{ a.tracks.length }}</template>
      </span>
      <span v-if="dlActive" class="apl-off-run">下载中 {{ dlActive }}</span>
      <button
        v-if="a.batchRunning || dlActive"
        class="apl-chip"
        title="取消排队中/下载中的离线任务"
        @click.stop="a.cancelAllDownloads()"
      >{{ a.batchRunning ? '取消整本' : '全部取消' }}</button>
      <button
        v-else
        class="apl-chip"
        :disabled="dlPending <= 0"
        :title="dlPending <= 0 ? '本节目录已全部缓存' : '把未缓存的章节加入离线队列（跳过已缓存）'"
        @click.stop="a.downloadAll()"
      ><AudioIcon name="download" :size="13" /> 整本未缓存</button>
    </div>

    <div class="apl-body">
      <div
        v-for="r in rows"
        :key="r.i"
        class="apl-row"
        :class="{ on: r.i === a.index }"
        :title="r.t.title"
        @click="choose(r.i)"
      >
        <span class="apl-i">{{ r.i + 1 }}</span>
        <span class="apl-t">{{ r.t.title }}</span>
        <span class="apl-r">
          <span v-if="r.label" class="apl-tag" :class="r.tone" :title="r.title">{{ r.label }}</span>
          <button
            v-if="r.active"
            class="apl-btn"
            title="取消这一章的离线"
            @click.stop="a.cancelDownload(r.t)"
          ><AudioIcon name="close" :size="12" /></button>
          <button
            v-else-if="offlineEnabled && !r.cached && (!r.job || r.job.status === 'error' || r.job.status === 'cancelled')"
            class="apl-btn"
            :title="r.job ? `重试离线（${r.title || '上次失败'}）` : '离线到本机'"
            @click.stop="a.downloadTrack(r.i)"
          ><AudioIcon name="download" :size="13" /></button>
        </span>
      </div>
      <div v-if="!a.tracks.length" class="apl-empty">目录里还没有可播放的曲目</div>
    </div>
  </div>
</template>

<style scoped>
.apl {
  --_fg: var(--mp-fg, var(--text-0));
  --_soft: var(--mp-fg-soft, var(--text-1));
  --_line: var(--mp-line, var(--border));
  --_solid: var(--mp-panel-solid, var(--bg-1));
  --_accent: var(--mp-accent, var(--brand));
  --_accent-soft: var(--mp-accent-soft, var(--brand-soft));

  position: absolute; inset: 0; z-index: 6;
  display: flex; flex-direction: column;
  background: var(--_solid);
  color: var(--_fg);
  border-radius: inherit;
  overflow: hidden;
}
/* 小窗卡片内嵌：不盖满父层，给一个上限并自己滚动 */
.apl.inline {
  position: relative; inset: auto; z-index: auto;
  margin-top: 8px; max-height: 240px;
  border-radius: 10px;
  border: 1px solid var(--_line);
}

.apl-head {
  display: flex; align-items: center; gap: 8px;
  padding: 12px 12px 9px;
  border-bottom: 1px solid var(--_line);
  flex: none;
}
.apl-title { font-size: 13px; font-weight: 700; }
.apl-title em { font-style: normal; font-weight: 500; font-size: 11.5px; opacity: 0.6; }
.apl-spacer { flex: 1; }
.apl-x {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; border-radius: 8px;
  background: transparent; border: none; color: var(--_soft); cursor: pointer;
}
.apl-x:hover { background: var(--_accent-soft); color: var(--_fg); }

.apl-offline {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 8px 12px;
  border-bottom: 1px solid var(--_line);
  font-size: 11px; color: var(--_soft);
  flex: none;
}
.apl-off-t { min-width: 0; }
.apl-off-run { color: var(--_accent); }
.apl-chip {
  margin-left: auto;
  display: inline-flex; align-items: center; gap: 4px;
  background: transparent; border: 1px solid var(--_line); color: var(--_soft);
  border-radius: 999px; cursor: pointer; font-size: 11px; padding: 3px 9px;
  font-family: var(--font);
}
.apl-chip:hover:not(:disabled) { border-color: var(--_accent); color: var(--_accent); }
.apl-chip:disabled { opacity: 0.4; cursor: default; }

.apl-body { flex: 1; min-height: 0; overflow: auto; padding: 6px 6px 12px; }
.apl-row {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 8px; border-radius: 8px; cursor: pointer;
  font-size: 12px; color: var(--_soft);
}
.apl-row:hover { background: var(--_accent-soft); color: var(--_fg); }
.apl-row.on { background: var(--_accent-soft); color: var(--_fg); }
.apl-row.on .apl-i { color: var(--_accent); font-weight: 700; }
.apl-i { min-width: 20px; font-family: var(--mono); font-size: 11px; opacity: 0.55; }
.apl-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.apl-r { margin-left: auto; display: flex; align-items: center; gap: 4px; flex: none; }
.apl-tag { font-size: 10.5px; font-family: var(--mono); white-space: nowrap; opacity: 0.62; }
.apl-tag.ok { color: #35a06f; opacity: 1; }
.apl-tag.run { color: var(--_accent); opacity: 1; }
.apl-tag.warn { color: #c1851f; opacity: 1; }
.apl-tag.bad { color: #d4505c; opacity: 1; cursor: help; }
.apl-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; border-radius: 6px;
  background: transparent; border: 1px solid var(--_line);
  color: var(--_soft); cursor: pointer; flex: none; padding: 0;
}
.apl-btn:hover { border-color: var(--_accent); color: var(--_accent); }
.apl-empty { padding: 18px 8px; text-align: center; font-size: 12px; color: var(--_soft); }
</style>
