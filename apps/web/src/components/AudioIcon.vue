<script setup lang="ts">
/**
 * 音乐播放器图标集（`#893m` 重做）。
 *
 * 统一口径与 `NavIcon.vue` 一致：24×24 视框、线性描边、圆端点、颜色走 `currentColor`，
 * 只画轮廓不混面性；只有「播放/暂停/上一首/下一首」用实心（媒体控件需要更高的识别度）。
 * 用 `v-html` 拼静态字符串：图标是**常量字面量**，不含任何用户输入。
 */
const PATHS: Record<string, string> = {
  /* 形态切换：两个错位矩形（表达「换个形态」而不是某个具体形状） */
  shape: '<rect x="3.6" y="3.6" width="11" height="11" rx="2.6"/><rect x="9.4" y="9.4" width="11" height="11" rx="2.6"/>',
  expand: '<path d="M9 3.4H3.4V9"/><path d="M20.6 9V3.4H15"/><path d="M3.4 15v5.6H9"/><path d="M15 20.6h5.6V15"/>',
  card: '<rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.6"/><path d="M3.4 9.2h17.2"/><path d="M8 13.4h8"/>',
  bar: '<rect x="2.8" y="9.2" width="18.4" height="5.6" rx="2.8"/>',
  pin: '<path d="M9.4 4.8h5.2l-.9 4.6 2.6 2.5v1.4H7.7v-1.4l2.6-2.5Z"/><path d="M12 13.3V19"/>',

  /* 媒体 */
  play: '<path d="M8.5 5.1v13.8L19.3 12Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="7" y="5" width="3.6" height="14" rx="1.3" fill="currentColor" stroke="none"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.3" fill="currentColor" stroke="none"/>',
  prev: '<path d="M19 6.3v11.4L10.6 12Z" fill="currentColor" stroke="none"/><path d="M6 6.2v11.6"/>',
  next: '<path d="M5 6.3v11.4L13.4 12Z" fill="currentColor" stroke="none"/><path d="M18 6.2v11.6"/>',

  /* 播放模式：随机 → 列表循环 → 单曲循环 → 顺序 */
  shuffle:
    '<path d="M16 4h4v4"/><path d="M4 20 20 4"/><path d="M20 16v4h-4"/><path d="m15 15 5 5"/><path d="M4 4l4 4"/>',
  loop:
    '<path d="m17 2.8 3.4 3.4L17 9.6"/><path d="M3.4 11.4V10a3.8 3.8 0 0 1 3.8-3.8h13.2"/><path d="m7 21.2-3.4-3.4L7 14.4"/><path d="M20.6 12.6V14a3.8 3.8 0 0 1-3.8 3.8H3.6"/>',
  'repeat-one':
    '<path d="m17 2.8 3.4 3.4L17 9.6"/><path d="M3.4 11.4V10a3.8 3.8 0 0 1 3.8-3.8h13.2"/><path d="m7 21.2-3.4-3.4L7 14.4"/><path d="M20.6 12.6V14a3.8 3.8 0 0 1-3.8 3.8H3.6"/><path d="M11.2 10.6h1.3v3.4"/>',
  order: '<path d="M4 12h15.4"/><path d="m14.6 7 5 5-5 5"/>',

  /* 收藏 / 列表 / 定时 / 音量 */
  heart:
    '<path d="M20.5 4.8a5.2 5.2 0 0 0-7.4 0L12 5.9l-1.1-1.1a5.2 5.2 0 1 0-7.4 7.4l1.1 1.1L12 20.7l7.4-7.4 1.1-1.1a5.2 5.2 0 0 0 0-7.4Z"/>',
  list: '<path d="M8.6 6h12"/><path d="M8.6 12h12"/><path d="M8.6 18h12"/><path d="M3.8 6h.01"/><path d="M3.8 12h.01"/><path d="M3.8 18h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3 1.9"/>',
  speed: '<path d="M20.6 17.8a8.6 8.6 0 1 0-17.2 0"/><path d="m12 17.8 3.6-4.9"/><circle cx="12" cy="17.8" r="1.1" fill="currentColor" stroke="none"/>',
  'volume-2':
    '<path d="M10.8 5 6.4 8.7H3v6.6h3.4L10.8 19V5Z"/><path d="M14.4 8.7a4.7 4.7 0 0 1 0 6.6"/><path d="M17.3 6a8.5 8.5 0 0 1 0 12"/>',
  'volume-1': '<path d="M10.8 5 6.4 8.7H3v6.6h3.4L10.8 19V5Z"/><path d="M14.4 8.7a4.7 4.7 0 0 1 0 6.6"/>',
  'volume-0':
    '<path d="M10.8 5 6.4 8.7H3v6.6h3.4L10.8 19V5Z"/><path d="m14.6 9.6 4.4 4.8"/><path d="M19 9.6l-4.4 4.8"/>',

  /* 其它 */
  close: '<path d="M6 6l12 12"/><path d="M18 6 6 18"/>',
  download: '<path d="M12 4v10.2"/><path d="m7.4 10.4 4.6 4.6 4.6-4.6"/><path d="M4.6 19.8h14.8"/>',
  check: '<path d="m5 12.6 4.4 4.4L19 6.6"/>',
};

defineProps<{
  name: string;
  size?: number;
  weight?: number;
}>();
</script>

<template>
  <svg
    class="mp-icon-svg"
    :width="size ?? 20"
    :height="size ?? 20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="weight ?? 1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    v-html="PATHS[name] ?? ''"
  />
</template>

<style scoped>
.mp-icon-svg { display: block; flex: none; }
</style>
