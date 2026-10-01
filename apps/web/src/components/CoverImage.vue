<script setup lang="ts">
/**
 * `#163` **封面图片**（共用组件）—— 真封面 / 生成的默认封面，二选一。
 *
 * ## ⚠️ 「封面」= 仅封面图片，**不含**图片下方的书名/作者/最新章节（用户 2026-10-01 明确口径）
 * 这两件事**互不干涉**：本组件只管「这块图片长什么样」，卡片下方的信息恒显示，由各页面自己渲染。
 * 曾经有过反向规则（`#172`：「有真封面就隐藏卡片下方的书名/作者」）—— 已撤销，理由见
 * `styles/ui-theme.ts` 里 {@link useDefaultCover} 下方的那段说明，**别再引入同类联动**。
 *
 * ## 本组件的完整规则（对齐上游，就这几条）
 * | 情况 | 封面图片 | 封面上是否画字 |
 * |---|---|---|
 * | 源站给了封面 **且加载成功** | 真图 | **不画** |
 * | 源站没给封面地址 | 默认封面（占位） | **画书名 + 作者** |
 * | 给了地址但**加载失败** | 默认封面（占位） | **画书名 + 作者** |
 * | 用户开启「强制使用默认封面」 | 默认封面（占位） | **画书名 + 作者** |
 *
 * 上游出处（逐条核对过，不是照印象写的）：
 * · 「强制 ⇒ 无视真实地址」→ `BookCover.load()`（`BookCover.kt:601-604`）；
 * · 「地址为空 ⇒ 直接给默认图并 invalidate」→ `BookCover.kt:606-614`；
 * · 「加载失败 ⇒ `needNameBitmap=true` 触发画字」→ `CoverImageView.kt:522-529`
 *   （Glide 的 `onLoadFailed` 里把 needNameBitmap 置真）+ `.error(defaultDrawable)`（`:629`）；
 * · 「加载成功 ⇒ `needNameBitmap.remove` 不画字」→ `CoverImageView.kt:531-543`；
 * · 真正的绘制入口 → `CoverImageView.onDraw()`（`:199-227`）：**`useDefaultCover` 或 needNameBitmap 为真才画**。
 *
 * ## 为什么要有这个组件（而不是各页面自己写 v-if）
 * 上游 `BookCover.load()` 是**所有封面**的唯一入口。本仓此前有 **12 处**各自手写的
 * `<img v-if=cover>` / `<div class="poster ph">`，同一条规则写了 12 遍 ——
 * 改一个设置就得改 12 处，漏一处就是「设置页显示已开启、书架上没生效」这种最难查的静默不一致。
 * 所以这里只做一次：**判空 → 生成 → 图片加载失败回落**，三件事全部收口。
 *
 * ## 生成封面的文字规则
 * · 画不画书名 / 作者 → `BookCover.upDefaultCover()`（`BookCover.kt:66-83`，分日/夜槽）；
 * · 文字清洗（去标点）→ `normalizeCoverText`（`CoverImageView.kt:52-55`，去 `\p{P}`）；
 * · 竖排 / 横排 → `coverHorizontal`（`BookCover.kt:78`）；
 * · 字号分档 → `coverTitleDivisor`（`CoverImageView.kt:80-92`）；
 * · 配色 → `coverTextColors`（**本仓扩展**，理由见该函数注释）。
 *
 * ## 作用域样式的注意点（改这里之前先看）
 * 父组件的 **scoped** 样式只会命中本组件的**根元素**（Vue 会把父的 scope id 加到子根上），
 * 所以父级给 `.poster` / `.cover` 这类**尺寸 + 圆角 + overflow** 样式仍然生效；
 * 但父级的 `.poster.ph .t` 这类**后代选择器不会**命中本组件内部的 `.t`。
 */
import { computed, ref } from 'vue';
import { useReaderStore } from '../stores/reader';
import { imgSrc } from '../utils/img';
import { coverParamsFor, coverTextColors, coverTitleDivisor, normalizeCoverText, useDefaultCover, withAlpha } from '../styles/ui-theme';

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

/**
 * 文字配色 —— 描边用主题底色、字面用主题强调色（照抄 `generateCoverBitmap`，
 * `CoverImageView.kt:391-396`：STROKE `backgroundColor` → FILL `accentColor`）。
 * ⚠️ 旧实现是白字 + 黑投影，落在内置默认封面那张**浅色宣纸底**上几乎看不见（本轮实测确认）。
 */
const ink = computed(() => {
  const t = reader.uiTheme;
  const c = coverTextColors(t.accentColor || '#A070FF', t.backgroundColor || '#0B0D12');
  return {
    fill: c.fill,
    strokeDark: withAlpha(c.strokeDark, c.alpha),
    strokeLight: withAlpha(c.strokeLight, c.alpha),
  };
});
/** 长书名降一档字号（上游 `coverTitleTextSize`：`viewWidth / 9`） */
const titleDiv = computed(() => coverTitleDivisor(Array.from(name.value).length));
</script>

<template>
  <img
    v-if="real" class="cv-img" :src="real" alt="" loading="lazy"
    @error="failed = true"
  />
  <div
    v-else
    class="cv-gen"
    :class="grad"
    :style="{
      ...bgStyle,
      '--cv-fill': ink.fill,
      '--cv-sd': ink.strokeDark,
      '--cv-sl': ink.strokeLight,
      '--cv-title-div': String(titleDiv),
    }"
  >
    <div class="cv-text" :class="{ h: reader.prefs.cover.coverHorizontal }">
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
  position: relative;
  width: 100%; height: 100%;
  border-radius: inherit;
  overflow: hidden;
  background-size: cover;
  background-position: center;
  background-color: var(--bg-3);
  /* 字号按**自身宽度**换算（对齐上游 `textSize = viewWidth / 7`，CoverImageView.kt:367/407）。
     cqw = 容器查询宽度单位，1cqw = 1% 容器宽 ⇒ `100cqw / 7` 就是 viewWidth/7。 */
  container-type: inline-size;
}
/* 文字：默认竖排（照抄上游默认 coverHorizontal=false），横排是用户显式选择的 */
.cv-text {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
/* 上游是「先描边（底色）、再填充（强调色）」两遍 drawText（CoverImageView.kt:391-396）。
   ⚠️ 但**不能照抄那一行的颜色**：上游的底是纯色、描边=底色（刻意造型），
   本仓的底是**图片**（内置默认封面就是浅色宣纸）⇒ 旧的白字+黑投影落在上面完全看不见。
   ⇒ 改成深浅双圈 text-shadow：底图明暗判断不出来，两边各画一圈，总有一侧起作用。
   偏移用 8 方位（4 正交 + 4 斜）近似 Android 的 STROKE，比纯 -webkit-text-stroke 更饱满。
   ⚠️ 别删掉任一圈：只留深圈 ⇒ 深色底图上字就没了；只留浅圈 ⇒ 浅色底图上字就没了。 */
.cv-text .t,
.cv-text .a {
  color: var(--cv-fill);
  font-family: inherit;
  /* 内圈/外圈偏移。作者描边按上游 `strokeWidth = textSize / 5` 比书名的 `/6` 宽 ⇒ 倍率放大 */
  --cv-k: 1;
  --cv-w: calc(0.055em * var(--cv-k));
  --cv-w2: calc(0.11em * var(--cv-k));
  text-shadow:
    var(--cv-sd) 0 0, var(--cv-sd) var(--cv-w) 0, var(--cv-sd) calc(var(--cv-w) * -1) 0,
    var(--cv-sd) 0 var(--cv-w), var(--cv-sd) 0 calc(var(--cv-w) * -1),
    var(--cv-sd) var(--cv-w) var(--cv-w), var(--cv-sd) calc(var(--cv-w) * -1) var(--cv-w),
    var(--cv-sd) var(--cv-w) calc(var(--cv-w) * -1), var(--cv-sd) calc(var(--cv-w) * -1) calc(var(--cv-w) * -1),
    var(--cv-sl) 0 0, var(--cv-sl) var(--cv-w2) 0, var(--cv-sl) calc(var(--cv-w2) * -1) 0,
    var(--cv-sl) 0 var(--cv-w2), var(--cv-sl) 0 calc(var(--cv-w2) * -1),
    var(--cv-sl) var(--cv-w2) var(--cv-w2), var(--cv-sl) calc(var(--cv-w2) * -1) var(--cv-w2),
    var(--cv-sl) var(--cv-w2) calc(var(--cv-w2) * -1), var(--cv-sl) calc(var(--cv-w2) * -1) calc(var(--cv-w2) * -1);
}

/* ---- 竖排（上游 `drawNameAuthor` 的默认分支）----
   书名列从左侧 20% 起（上游 startX = renderWidth * 0.2f；逐列向右 = vertical-lr），
   作者单列靠右 80%（上游 startX = renderWidth * 0.8f），
   两列都**底部对齐**（上游 `coverTitleColumnStartY` / `startY = viewHeight*0.95 - …`）。 */
.cv-text:not(.h) {
  writing-mode: vertical-lr;
  text-orientation: upright;
}
.cv-text:not(.h) .t {
  position: absolute;
  left: 18%; bottom: 6%;
  max-height: 74%;
  font-size: calc(100cqw / var(--cv-title-div, 7));
  font-weight: 800;
  line-height: 1.15;
  overflow: hidden;
}
.cv-text:not(.h) .a {
  position: absolute;
  right: 14%; bottom: 6%;
  max-height: 60%;
  font-size: calc(100cqw / 10); /* 上游 authorPaint.textSize = viewWidth / 10 */
  font-weight: 500;
  line-height: 1.2;
  --cv-k: 1.2;
  overflow: hidden;
}

/* ---- 横排（上游 `drawHorizontalTextCover`，CoverImageView.kt:428-498）----
   书名占 78% 宽居中、起点 viewHeight*0.1，最多 4 行（HORIZONTAL_TITLE_MAX_LINES）；
   作者右对齐、基线 viewHeight*0.92、宽 65%。 */
.cv-text.h { display: flex; flex-direction: column; }
.cv-text.h .t {
  margin: 9% auto 0;
  width: 78%;
  text-align: center;
  font-size: calc(100cqw / var(--cv-title-div, 7));
  font-weight: 800;
  line-height: 1.2;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.cv-text.h .a {
  margin: auto 10% 8% auto;
  max-width: 65%;
  text-align: right;
  font-size: calc(100cqw / 10);
  font-weight: 500;
  --cv-k: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 没画任何文字时（都关了）也别让封面全空 —— 保留渐变即可，无需占位 */
</style>
