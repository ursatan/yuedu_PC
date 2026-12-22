<script setup lang="ts">
/**
 * R57（B9）路由进度细条（宿主：`layouts/MainLayout.vue` 根部，全局唯一）。
 *
 * 逻辑在 `src/route-progress.ts`（`beforeEach` → `afterEach/onError` 计数 + 160ms 延迟）；
 * 这里只负责画：2px 顶部条 + 跑马灯。
 *
 * `prefers-reduced-motion`：全局兜底会把动画压到 1ms（`theme.css:357`），
 * 无限循环的跑马灯在那一档等于「闪」—— 所以这里用 `matchMedia` 换成**静态条**，
 * 而不是让兜底规则去处理（加一条 `@media` 只会让 `audit-media` 多一块）。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { routeProgressVisible } from '../route-progress';

const reduceMotion = ref(false);
let mq: MediaQueryList | null = null;
const onMq = (): void => {
  reduceMotion.value = !!mq?.matches;
};

onMounted(() => {
  mq = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  onMq();
  mq?.addEventListener?.('change', onMq);
});
onBeforeUnmount(() => {
  mq?.removeEventListener?.('change', onMq);
});

const visible = computed(() => routeProgressVisible.value);
</script>

<template>
  <div v-if="visible" class="route-progress" :class="{ still: reduceMotion }" role="progressbar" aria-label="页面加载中">
    <i class="rp-fill"></i>
  </div>
</template>

<style scoped>
.route-progress {
  position: fixed; inset: 0 0 auto 0; height: 2px; z-index: 1400;
  background: var(--brand-soft, rgba(79, 140, 255, 0.14));
  pointer-events: none; overflow: hidden;
}
.rp-fill {
  display: block; height: 100%; width: 30%;
  background: var(--brand, #4f8cff);
  animation: rp-run 0.9s ease-in-out infinite;
}
/* 减少动效：静态满条（宽度 100% 而不是 30%，避免停在左侧看着像卡住） */
.route-progress.still .rp-fill { width: 100%; animation: none; opacity: 0.75; }
@keyframes rp-run {
  from { transform: translateX(-100%); }
  to { transform: translateX(340%); }
}
</style>
