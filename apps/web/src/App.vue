<script setup lang="ts">
// 全局 Toast 宿主（源登录按钮等操作的反馈出口，见 src/toast.ts）
import ToastHost from './components/ToastHost.vue';
</script>

<template>
  <router-view />
  <ToastHost />
</template>
