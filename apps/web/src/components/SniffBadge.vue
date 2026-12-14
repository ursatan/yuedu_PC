<script setup lang="ts">
/**
 * 共享「嗅探」按钮（用户 2026-12-06：「抽成共享组件」，与阅读页那枚**外观一致**）。
 *
 * 阅读页原本有一枚 `.rd-sniff-badge`（收起态：圆形 34px，「嗅」字），
 * 应用内浏览器的嗅探入口却是个工具栏小按钮 ⇒ 两处观感不一致。
 * 这里把「圆形嗅探徽标」的样式与文案抽出来，两边共用同一份实现（改样式只改这里）。
 *
 * 只负责**外观与点击**：真正的嗅探逻辑仍由调用方提供（阅读页走 `openSniffPlayer`，
 * 应用内浏览器走 `sniffHere`），避免把两套判据塞进组件里。
 */
withDefaults(
  defineProps<{
    /** 进行中（显示省略号 + 禁用） */
    busy?: boolean;
    /** 悬浮提示 */
    title?: string;
  }>(),
  { busy: false, title: '嗅探本页媒体（视频/直播直链）' },
);

defineEmits<{ (e: 'click'): void }>();
</script>

<template>
  <button
    type="button"
    class="sniff-badge"
    :disabled="busy"
    :title="busy ? '嗅探中…' : title"
    data-sniff-badge
    @click="$emit('click')"
  >{{ busy ? '…' : '嗅' }}</button>
</template>

<style scoped>
/**
 * 与 `ReaderOverlay` 的 `.rd-sniff-badge` **逐值一致**（定稿口径：两处必须同一个样子）。
 * 颜色用 rgba 而非主题变量：它常年浮在正文/网页上（背景不可预知），半透明浅色最稳。
 */
.sniff-badge {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 6;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(30, 32, 36, 0.72);
  color: #e8eaed;
  font-size: 13px;
  cursor: pointer;
  backdrop-filter: blur(6px);
}
.sniff-badge:hover { background: rgba(255, 255, 255, 0.2); }
.sniff-badge:disabled { opacity: 0.55; cursor: default; }
</style>
