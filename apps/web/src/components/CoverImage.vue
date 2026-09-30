<script setup lang="ts">
/**
 * `#163` **封面**（共用组件）—— 真封面 / 生成的默认封面，二选一。
 *
 * ## 为什么要有这个组件（而不是各页面自己写 v-if）
 * 上游 `BookCover.load()`（`BookCover.kt:95-132`）是**所有封面**的唯一入口：
 * `useDefaultCover` 为真时无视真实封面地址、直接给生成的默认封面；失败时也回落到默认封面。
 * 本仓此前有 **12 处**各自手写的 `<img v-if=cover>` / `<div class="poster ph">`，
 * 同一条规则写了 12 遍 —— 改一个设置（比如「强制默认封面」）就得改 12 处，漏一处就是
 * 「设置页显示已开启、书架上没生效」这种最难查的静默不一致。
 * 所以这里只做一次：**判空 → 生成 → 图片加载失败回落**，三件事全部收口。
 *
 * ## 生成封面的规则（照抄上游）
 * · 画不画书名 / 作者 → `BookCover.upDefaultCover()`（`BookCover.kt:66-83`，分日/夜槽）；
 * · 文字清洗（去标点）→ `normalizeCoverText`（`CoverImageView.kt:52-55`，去 `\p{P}`）；
 * · 竖排 / 横排 → `coverHorizontal`（`BookCover.kt:78`）；
 * · 底图 → `defaultCover` / `defaultCoverDark`（`BookCover.kt:72/76`）；没有底图 = 本仓的内置渐变。
 *
 * ## 作用域样式的注意点（改这里之前先看）
 * 父组件的 **scoped** 样式只会命中本组件的**根元素**（Vue 会把父的 scope id 加到子根上），
 * 所以父级给 `.poster` / `.cover` 这类**尺寸**样式仍然生效；但父级的 `.poster.ph .t` 这类
 * **后代选择器不会**命中本组件内部的 `.t` —— 本组件的内部样式全部自己带（见下方 <style>）。
 */
import { computed, ref } from 'vue';
import { useReaderStore } from '../stores/reader';
import { imgSrc } from '../utils/img';
import { coverParamsFor, normalizeCoverText, useDefaultCover } from '../styles/ui-theme';

const props = defineProps<{
  /** 源站给的封面地址（可空） */
  cover?: string | null;
  sourceId?: string;
  /** 书名 / 标题（生成封面时画上去） */
  title?: string | null;
  /** 作者（生成封面时画上去；仅当画了书名才有意义 —— 上游联动） */
  author?: string | null;
  /** 用来挑内置渐变底色的下标（与原各页面的 `posterClass(i)` 同一算法：`p1`~`p8`） */
  index?: number;
  /**
   * **只画图、不画字** —— 给**自带信息层**的卡片用（书架 / 首页的「继续阅读」卡：
   * 它们本来就在封面上叠了标题+作者+进度，生成封面再画一遍就是两行字）。
   * ⚠️ 用了 `plain` 的地方，「显示书名/作者/横排」这些开关由**父组件**通过
   * {@link coverGenShowsText} 自行决定要不要隐藏自己的信息层（书架/首页已这么做了），
   * 否则开关在这些卡片上就成了「不起作用的设置」。
   */
  plain?: boolean;
}>();

const reader = useReaderStore();

/** 这一张要不要走生成封面（强制开关优先，其次「源站根本没给」） */
const useDefault = computed(() => useDefaultCover(props.cover, reader.prefs.cover));
/** 图片加载失败 ⇒ 也回落到生成封面（上游 load() 的 placeholder/error 就是 defaultDrawable） */
const failed = ref(false);
const real = computed(() => {
  if (useDefault.value || failed.value) return '';
  return imgSrc(props.cover, { sourceId: props.sourceId ?? '', cover: true });
});

const params = computed(() => coverParamsFor(reader.prefs.cover, reader.uiIsNight));
const keepPunct = computed(() => reader.prefs.cover.coverKeepPunctuation);
const name = computed(() => (params.value.showName ? normalizeCoverText(props.title, keepPunct.value) : ''));
/** 上游 `CoverConfigFragment.kt:52-55`：书名不画时作者选项是禁用的 ⇒ 作者也不画 */
const author = computed(() => (params.value.showAuthor && name.value ? normalizeCoverText(props.author, keepPunct.value) : ''));
/** 用户给默认封面配的底图（没有 = 内置渐变 p1~p8） */
const bgStyle = computed(() => (params.value.bgImage ? { backgroundImage: `url("${params.value.bgImage}")` } : undefined));
const grad = computed(() => `p${((props.index ?? 0) % 8) + 1}`);
</script>

<template>
  <img
    v-if="real" class="cv-img" :src="real" alt="" loading="lazy"
    @error="failed = true"
  />
  <div v-else class="cv-gen" :class="grad" :style="bgStyle">
    <div v-if="!plain" class="cv-text" :class="{ h: reader.prefs.cover.coverHorizontal }">
      <span v-if="name" class="t">{{ name }}</span>
      <span v-if="author" class="a">{{ author }}</span>
    </div>
  </div>
</template>

<style scoped>
/* 尺寸交给父级的 class（.poster / .cover），这里只管「自己那层」长什么样 */
.cv-img {
  width: 100%; height: 100%; object-fit: cover; display: block;
  border-radius: inherit;
}
.cv-gen {
  width: 100%; height: 100%;
  display: flex; flex-direction: column; justify-content: flex-end;
  padding: 9% 8%;
  border-radius: inherit;
  overflow: hidden;
  background-size: cover;
  background-position: center;
  background-color: var(--bg-3);
}
/* 文字：默认竖排（照抄上游默认 coverHorizontal=false），横排是用户显式选择的 */
.cv-text {
  display: flex; flex-direction: column; gap: 6px;
  writing-mode: vertical-rl; text-orientation: upright;
  max-height: 86%;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.94);
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.6);
}
.cv-text.h { writing-mode: horizontal-tb; text-orientation: mixed; }
.cv-text .t { font-size: 13px; font-weight: 800; line-height: 1.2; }
.cv-text .a { font-size: 10px; opacity: 0.78; font-weight: 500; }
/* 没画任何文字时（都关了）也别让封面全空 —— 保留渐变即可，无需占位 */
</style>
