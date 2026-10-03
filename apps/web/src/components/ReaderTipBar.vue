<!--
  `#221`：**页眉 / 页脚**（一条组件两用，`zone` 区分）。

  ## 为什么要单独一个组件
  页眉页脚的**信息位是三段的**（左 / 中 / 右，各自一个模板），
  且字号、颜色、内边距、分隔线**全部独立**于正文（上游 `ReadBookConfig.kt:922-948`）。
  把它们塞进 `ReaderOverlay` 会再长出两个 100 行的 computed —— 那个文件已经 2400+ 行了。

  ## 与上游的对齐
  · 三段信息位 + 模板 = `ReadTipConfig.kt` + `ReaderInfoTemplate.kt`；
  · 「隐藏」语义：`headerMode`（0 自动隐藏 / 1 显示 / 2 隐藏）、`footerMode`（0 显示 / 1 隐藏）。
  ★ 差异：`headerMode = 0` 上游是「状态栏显示时隐藏」，Web 没有状态栏 ⇒ 由**父组件**
    按「向下滚动时收起」判（滚动状态在 `ReaderOverlay` 里，这里不自己监听）。

  ## 空三段怎么办
  三段都空时**不占位**（整条收掉）—— 否则用户会看到一条永远空白的横条，
  而「页眉我明明关掉了」这种反馈缺失正是难查的一类问题。
-->
<script setup lang="ts">
import { computed } from 'vue';
import { useReaderStore } from '../stores/reader';

const props = defineProps<{
  /** `header` = 页眉 / `footer` = 页脚 */
  zone: 'header' | 'footer';
  /** 三段文本（**已渲染好的**，模板解析在 `ReaderOverlay` 里做一次，两边共用） */
  left?: string;
  middle?: string;
  right?: string;
}>();

const r = useReaderStore();
const isHeader = computed(() => props.zone === 'header');
const s = computed(() => r.readStyle);

/** 三段全空 ⇒ 整条不渲染（见文件头「空三段怎么办」） */
const empty = computed(() => !(props.left || props.middle || props.right));

const style = computed<Record<string, string>>(() => {
  const rs = s.value;
  const p = isHeader.value
    ? { t: rs.headerPaddingTop, r: rs.headerPaddingRight, b: rs.headerPaddingBottom, l: rs.headerPaddingLeft }
    : { t: rs.footerPaddingTop, r: rs.footerPaddingRight, b: rs.footerPaddingBottom, l: rs.footerPaddingLeft };
  return {
    ...r.readerTipVars,
    paddingTop: `${Math.max(0, p.t ?? 0)}px`,
    paddingRight: `${Math.max(0, p.r ?? 16)}px`,
    paddingBottom: `${Math.max(0, p.b ?? 0)}px`,
    paddingLeft: `${Math.max(0, p.l ?? 16)}px`,
  };
});

const showLine = computed(() => (isHeader.value ? s.value.showHeaderLine : s.value.showFooterLine));
</script>

<template>
  <div
    v-if="!empty"
    class="rd-tip"
    :class="[isHeader ? 'rd-tip-header' : 'rd-tip-footer', { 'rd-tip-line': showLine }]"
    :style="style"
    :data-tip-zone="zone"
  >
    <span class="rd-tip-l" :title="left">{{ left }}</span>
    <span class="rd-tip-m" :title="middle">{{ middle }}</span>
    <span class="rd-tip-r" :title="right">{{ right }}</span>
  </div>
</template>

<style scoped>
/* ★ 页眉页脚是**固定悬浮**的（不随正文滚动）—— 定位由父容器决定，这里只管内部排版。
   用户 2026-10-03 的原话：「页眉（固定悬浮不随页面滚动）」「页脚（固定悬浮不随页面滚动）」。 */
.rd-tip {
  /* ★ `#231` 两处（都是用户 2026-10-03 报的）：
     ① 这里曾有一条 `max-width: 920px`（初版遗留）⇒ **最大化后页眉/页脚不跟着变宽**
        （实测窄 903px → 最大化仍 920px，而面板已 1440px）。
     ② 宽度对齐**正文内容区**：`justify-self: start/end` 会把左段/右段推到容器两端，
        最大化后信息就散在整屏两边、与居中的正文对不上。
        ⇒ 盒子宽度 = `100% - 2×16`（16 = `.se-body` 的左右 padding），与正文**逐像素同宽**，
        再水平居中；里面的三段仍在盒子内左/中/右分布。 */
  /* ★ `#231`：宽度与 `.se-body`（正文盒子）**用同一套约束** ——
     窄卡片时两者都 = 容器宽；最大化时两者都 = `min(918px, 100%)` 居中。
     （之前这里自己写死 `max-width:920px` / `calc(100% - 32px)`，与正文对不上：
       实测窄卡片 header 871 vs body 903、最大化 1391 vs 918。） */
  flex: 0 0 auto;
  width: 100%;
  max-width: min(918px, 100%);
  margin-left: auto; margin-right: auto;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
  font-size: var(--rd-tip-fs, 12px);
  color: var(--rd-tip-color, inherit);
  line-height: 1.4;
  user-select: none;
}
.rd-tip-l { justify-self: start; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-tip-m { justify-self: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-tip-r { justify-self: end; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 分隔线：页眉画在**下边**（它是正文的上边界），页脚画在**上边**
   —— 上游 `showHeaderLine` / `showFooterLine` 就是这两条，方向按「朝向正文」理解。 */
.rd-tip-line.rd-tip-header { border-bottom: 1px solid var(--rd-tip-divider, currentColor); }
.rd-tip-line.rd-tip-footer { border-top: 1px solid var(--rd-tip-divider, currentColor); }
</style>
