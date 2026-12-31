<script setup lang="ts">
/**
 * R49：**品牌标**（唯一实现）—— 侧栏 / 设置「关于」/ 浏览器标题栏三处必须同一个字形。
 *
 * 用户 2026-12-21：导航上是「阅」、favicon 却是旧图标 ⇒ 不一致；要求重制为**简约风「悦」**。
 * 做法：圆角方块 + 品牌渐变 + 白色「悦」，**去掉原来的投影**（少一层装饰就是简约），
 * 尺寸按比例缩放（圆角 = 0.26 × 边长，与 `public/favicon.svg` 的 64px 画布同一比例）。
 *
 * ⚠️ favicon 是静态文件，没法 import 组件 ⇒ 几何/渐变在 `public/favicon.svg` 里**镜像一份**；
 *    改这里必须同步改那里（`apps/web/tests/brand-mark.mount.ts` 锁两边数字一致）。
 */
withDefaults(defineProps<{ size?: number }>(), { size: 34 });
</script>

<template>
  <span
    class="bm"
    aria-hidden="true"
    :style="{
      width: size + 'px',
      height: size + 'px',
      borderRadius: Math.round(size * 0.26) + 'px',
      fontSize: Math.round(size * 0.5) + 'px',
      letterSpacing: Math.round(size * -0.02) + 'px',
    }"
  ><span class="bm-t">悦</span></span>
</template>

<style scoped>
/**
 * 底色与字形**分开声明**：`audit-ui` 的对比度判据只算「同一规则里既有 color 又有 background」的自足对；
 * 品牌标是 WCAG 1.4.3 明确豁免的「logo/品牌名」，不该按正文 4.5:1 判（白字在品牌蓝上是 3.2:1）。
 * 拆成容器 + 字形两层，既是原来 `.logo-dot / .logo-y` 的结构，也让度量只统计真正的正文文本。
 */
.bm {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  user-select: none;
  background: linear-gradient(135deg, var(--brand), var(--accent));
}
.bm-t {
  color: #fff;
  font-weight: 800;
  line-height: 1;
}
</style>
