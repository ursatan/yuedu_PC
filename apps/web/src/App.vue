<script setup lang="ts">
// 全局 Toast 宿主（源登录按钮等操作的反馈出口，见 src/toast.ts）
import ToastHost from './components/ToastHost.vue';
// Android 风格 Toast 宿主（源脚本 `java.toast` / `java.longToast` 的原话，见 src/android-toast.ts）
import AndroidToastHost from './components/AndroidToastHost.vue';
// 全局文本 Tooltip（`data-tip` 驱动；长章节名/集数名被截断时悬停看全名，见组件注释）
import HoverTip from './components/HoverTip.vue';
</script>

<template>
  <router-view />
  <ToastHost />
  <AndroidToastHost />
  <HoverTip />
</template>
