<script setup lang="ts">
/**
 * RuleFieldEditor —— 规则字段编辑框
 *  - 常态：CodeMirror 紧凑编辑器（行号 + JS 高亮），外层容器整体拉伸（**仅竖直、水平锁定**，textarea 式把手）
 *  - 双击一次 → 直达 CodeField 原生增强编辑器（字号 / 多配色主题 / 补全 / 快捷符号 / js-beautify 格式化）
 */
import { computed, ref } from 'vue';
import CodeField from './CodeField.vue';

const props = defineProps<{ modelValue: string; rows?: number; label?: string; placeholder?: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>();

const cf = ref<InstanceType<typeof CodeField> | null>(null);

/** 外层容器初始高度（行数驱动），整体可竖直拉伸 */
const boxHeight = computed(() => Math.min((props.rows ?? 2) * 20 + 10, 220) + 'px');

/** 双击一次 → 直达原生增强编辑器（zoom 面板） */
function openEnhanced() {
  cf.value?.openZoom();
}
</script>

<template>
  <div class="rfe-wrap">
    <!-- 整体拉伸容器（resize: vertical = 仅竖直；把手在右下角，textarea 式） -->
    <div class="rfe-box" :style="{ height: boxHeight }" @dblclick="openEnhanced">
      <CodeField
        ref="cf"
        :model-value="modelValue"
        :rows="rows"
        :zoomable="false"
        fill-h
        :zoom-title="label"
        @update:model-value="emit('update:modelValue', $event)"
      />
    </div>
    <div class="rfe-tip">双击进入增强编辑器（高亮 / 多配色主题 / 补全 / 快捷符号 / 格式化）</div>
  </div>
</template>

<style scoped>
.rfe-wrap { width: 100%; }
.rfe-box {
  resize: vertical;          /* 仅竖直方向拉伸（textarea 式把手） */
  overflow: auto;
  min-height: 42px;
  max-height: 60vh;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--bg-0);
}
.rfe-box:focus-within { border-color: var(--acc-dim); }
/* 内层编辑器贴合外框：去内边框/圆角，整个区域一体拉伸 */
.rfe-box :deep(.cf-wrap .cf-compact) {
  border: none;
  border-radius: 0;
  background: transparent;
}
.rfe-box :deep(.cf-tip) { display: none; }
.rfe-tip { font-size: 10px; color: var(--faint); margin-top: 1px; user-select: none; }
</style>
