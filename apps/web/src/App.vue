<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watchEffect } from 'vue';
import { useReaderStore } from './stores/reader';
// 全局 Toast 宿主（源登录按钮等操作的反馈出口，见 src/toast.ts）
import ToastHost from './components/ToastHost.vue';
// Android 风格 Toast 宿主（源脚本 `java.toast` / `java.longToast` 的原话，见 src/android-toast.ts）
import AndroidToastHost from './components/AndroidToastHost.vue';
// 全局文本 Tooltip（`data-tip` 驱动；长章节名/集数名被截断时悬停看全名，见组件注释）
import HoverTip from './components/HoverTip.vue';
// `#482` 内嵌验证浮层（撞 CF/验证码时不弹独立 Chrome，在页面里过）
import VerificationOverlay from './components/VerificationOverlay.vue';
import { registerVerificationOpener, type VerificationRequest } from './utils/verification-gate';

const reader = useReaderStore();

/**
 * `#482` 验证浮层的**全局宿主**。
 *
 * 为什么挂在这里（而不是发现页/阅读页各自弹）：撞 CF 的不止发现页 —— 详情页、目录页、
 * 正文页都会撞（`antibot-replay` 是引擎的**每一跳**都过）。放在 App 上任何 `runAction`
 * 都能用同一扇门（去重见 `utils/verification-gate.ts`），不必在每个页面重复接一遍。
 */
const vfReq = ref<VerificationRequest | null>(null);
let vfDone: ((ok: boolean) => void) | null = null;
onMounted(() => {
  registerVerificationOpener((req, done) => {
    vfReq.value = req;
    vfDone = done;
  });
});
onBeforeUnmount(() => registerVerificationOpener(null));
function settleVerification(ok: boolean): void {
  const done = vfDone;
  vfDone = null;
  vfReq.value = null;
  done?.(ok);
}

/**
 * `#163`：把**界面主题**的 CSS 变量写到 `<html>`（inline style ⇒ 覆盖 `theme.css` 的 `:root` 字面值）。
 *
 * ## 为什么放在这里（而不是 main.ts / App 挂载后）
 * `main.ts` 在 **mount 之前** await 了 `hydratePrefs()` —— 所以 App 首次 setup 时
 * 偏好已经对齐完，`watchEffect` 首次执行（`immediate` 默认就是同步首跑）拿到的就是**正确值**，
 * 不存在「先按默认画一帧再跳变」的闪烁。
 *
 * ## 两个同时要做的联动
 * · `color-scheme` —— 浏览器原生控件（滚动条 / input / EP 弹层）按它选明暗；
 * · `html.dark` —— Element Plus 的暗色变量走 `.dark` 选择器（`element-plus/theme-chalk/dark/css-vars.css`），
 *   界面换成亮色主题时**必须摘掉**，否则设置页里的 EP 输入框还是黑底白字（实测过）。
 *   `main.ts` 里那个无条件的 `classList.add('dark')` 只是**首帧前的初值**，这里会纠正它。
 */
watchEffect(() => {
  const root = document.documentElement;
  const vars = reader.uiThemeVars;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  // 背景色决定明暗（不用 isNightTheme：本仓「深色」预设 isNightTheme=true，
  // 但用户完全可以把一套 isNightTheme=false 的主题配色改成暗的 —— 看底色说话才不会自相矛盾）
  const light = reader.uiBgIsLight;
  root.style.colorScheme = light ? 'light' : 'dark';
  root.classList.toggle('dark', !light);
});
</script>

<template>
  <router-view />
  <ToastHost />
  <AndroidToastHost />
  <HoverTip />
  <VerificationOverlay
    v-if="vfReq"
    :source-id="vfReq.sourceId"
    :session-id="vfReq.sessionId"
    :url="vfReq.url"
    :title="vfReq.title"
    @cleared="settleVerification(true)"
    @close="settleVerification(false)"
  />
</template>
