<script setup lang="ts">
/**
 * B1 阅读统计看板（用户 2026-11-06 拍板的口径）。
 *
 * - **按日数据**来自 `utils/read-stats.ts` 的本地日桶（localStorage，只在本机）；
 * - **历史总额**仍来自服务端 `read-records` 的按书累计（旧数字不能被抹掉），
 *   与本地日桶**口径不同**，界面上并列展示、不做加总；
 * - 单日 `sec > 60` 才算「有效日」，连续天数按有效日计算。
 *
 * 组件自包含（不依赖路由），既可由 App 的浮层托管，也可将来直接挂到某个页面。
 */
import { computed, onMounted, ref } from 'vue';

import { listReadRecords } from '../user-data';
import {
  VALID_DAY_MIN_SEC,
  recentDayRows,
  todaySec,
  validDayStreak,
} from '../utils/read-stats';

const props = withDefaults(defineProps<{ closable?: boolean }>(), { closable: true });
const emit = defineEmits<{ (e: 'close'): void }>();

const range = ref<7 | 30>(7);
const now = new Date();
const todaySecValue = ref(todaySec(now));
const streak = ref(validDayStreak(now));

const rows = computed(() => recentDayRows(range.value, now));
const rangeSec = computed(() => rows.value.reduce((sum, r) => sum + r.sec, 0));
const validCount = computed(() => rows.value.filter((r) => r.valid).length);
const peakSec = computed(() => Math.max(1, ...rows.value.map((r) => r.sec)));
const allZero = computed(() => rangeSec.value <= 0);

/** 历史总额（秒）；`null` = 服务端不可用 */
const historySec = ref<number | null>(null);
const historyLoading = ref(true);

onMounted(async () => {
  try {
    // `aggregate=true` = 跨设备按书聚合（ReadRecordShow 形状）；这里只取 readTime 求和
    const list = await listReadRecords(true);
    const ms = list.reduce((sum, r) => sum + (Number.isFinite(r.readTime) ? r.readTime : 0), 0);
    historySec.value = Math.round(ms / 1000);
  } catch {
    historySec.value = null;
  } finally {
    historyLoading.value = false;
  }
});

function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} 秒`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

function barHeight(sec: number): string {
  if (sec <= 0) return '2px';
  const pct = (sec / peakSec.value) * 100;
  return `max(4px, ${pct}%)`;
}

function dayTip(key: string, sec: number): string {
  const md = key.slice(5).replace('-', ' 月 ') + ' 日';
  return `${md} · ${sec > VALID_DAY_MIN_SEC ? '有效阅读 ' : '阅读 '}${fmt(sec)}`;
}

function shortKey(key: string): string {
  return key.slice(5);
}
</script>

<template>
  <section class="st">
    <header class="st-head">
      <div>
        <h1>阅读统计</h1>
        <p class="st-sub">按日统计只存在本机浏览器 · 不上云</p>
      </div>
      <button
        v-if="props.closable"
        class="st-close"
        type="button"
        title="关闭（Esc）"
        @click="emit('close')"
      >×</button>
    </header>

    <div class="st-cards">
      <div class="st-card">
        <span class="st-label">今日</span>
        <strong class="st-value">{{ fmt(todaySecValue) }}</strong>
        <span class="st-hint">本地日桶</span>
      </div>
      <div class="st-card">
        <span class="st-label">近 {{ range }} 天</span>
        <strong class="st-value">{{ fmt(rangeSec) }}</strong>
        <span class="st-hint">有效 {{ validCount }} 天</span>
      </div>
      <div class="st-card">
        <span class="st-label">连续有效日</span>
        <strong class="st-value">{{ streak }}<small> 天</small></strong>
        <span class="st-hint">单日 &gt; {{ VALID_DAY_MIN_SEC }} 秒</span>
      </div>
      <div class="st-card">
        <span class="st-label">历史总额</span>
        <strong class="st-value">
          {{ historySec !== null ? fmt(historySec) : historyLoading ? '读取中…' : '不可用' }}
        </strong>
        <span class="st-hint">服务端按书累计</span>
      </div>
    </div>

    <div class="st-chart-head">
      <h2>最近 {{ range }} 天</h2>
      <div class="st-range">
        <button
          v-for="n in [7, 30] as const"
          :key="n"
          type="button"
          :class="{ on: range === n }"
          @click="range = n"
        >{{ n }} 天</button>
      </div>
    </div>

    <div class="st-chart" :class="{ dense: range === 30 }">
      <div
        v-for="row in rows"
        :key="row.key"
        class="st-col"
        :title="dayTip(row.key, row.sec)"
      >
        <div class="st-track">
          <div
            class="st-bar"
            :class="{ valid: row.valid, flat: row.sec <= 0 }"
            :style="{ height: barHeight(row.sec) }"
          ></div>
        </div>
      </div>
    </div>
    <div class="st-axis">
      <span>{{ shortKey(rows[0]?.key ?? '') }}</span>
      <span v-if="allZero" class="st-axis-mid">还没有本地统计，去读一会儿书吧</span>
      <span>{{ shortKey(rows[rows.length - 1]?.key ?? '') }}</span>
    </div>

    <footer class="st-foot">
      <p>口径：只统计正文阅读；自动滚动、朗读（听书）与页面隐藏时不计时。</p>
      <p>单日阅读超过 {{ VALID_DAY_MIN_SEC }} 秒记为「有效日」，连续天数按有效日计算。</p>
      <p>「历史总额」来自服务端的按书累计（含统计启用前的记录），与按日统计口径不同，两者不做加总。</p>
      <p>清缓存或换浏览器会丢失按日数据；历史总额保存在服务端，不受影响。</p>
    </footer>
  </section>
</template>

<style scoped>
.st {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 22px 24px 24px;
  color: var(--text-0);
}
.st-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.st-head h1 {
  margin: 0;
  font-size: 19px;
  font-weight: 650;
  letter-spacing: 0.2px;
}
.st-sub {
  margin: 5px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.st-close {
  flex: none;
  width: 30px;
  height: 30px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--bg-2);
  color: var(--text-1);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.st-close:hover {
  border-color: var(--brand);
  color: var(--brand);
}

.st-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.st-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 13px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--bg-2);
}
.st-label {
  font-size: 12px;
  color: var(--text-1);
}
.st-value {
  font-size: 19px;
  font-weight: 650;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.st-value small {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-1);
}
.st-hint {
  font-size: 11px;
  color: var(--muted);
}

.st-chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 2px;
}
.st-chart-head h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.st-range {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 9px;
  background: var(--bg-2);
}
.st-range button {
  border: 0;
  border-radius: 7px;
  padding: 4px 10px;
  background: transparent;
  color: var(--text-1);
  font-size: 12px;
  cursor: pointer;
}
.st-range button.on {
  background: var(--brand-soft);
  color: var(--brand);
}

.st-chart {
  display: flex;
  align-items: stretch;
  gap: 6px;
  height: 132px;
  padding-top: 6px;
}
.st-chart.dense {
  gap: 3px;
}
.st-col {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
}
.st-track {
  display: flex;
  flex: 1 1 0;
  align-items: flex-end;
  min-width: 0;
  border-radius: 6px 6px 3px 3px;
  background: var(--bg-2);
  overflow: hidden;
}
.st-bar {
  width: 100%;
  border-radius: 6px 6px 3px 3px;
  background: color-mix(in srgb, var(--brand) 42%, transparent);
  transition: height 0.18s ease;
}
.st-bar.valid {
  background: var(--brand);
}
.st-bar.flat {
  background: var(--bg-3);
}
.st-axis {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-top: -10px;
  font-size: 11px;
  color: var(--muted);
}
.st-axis-mid {
  color: var(--muted);
  opacity: 0.8;
}

.st-foot {
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.st-foot p {
  margin: 0 0 6px;
  font-size: 11px;
  line-height: 1.65;
  color: var(--muted);
}
.st-foot p:last-child {
  margin-bottom: 0;
}

@media (max-width: 720px) {
  .st-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
