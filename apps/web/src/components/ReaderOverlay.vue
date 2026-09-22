<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import { useReaderStore } from '../stores/reader';
import RichIntro from './RichIntro.vue';

const r = useReaderStore();
import { computed, ref, watch } from 'vue';

// 漫画模式：kind=image 时段落即图片 URL，整宽渲染
const isComic = computed(() => r.detail?.kind === 'image');
// 图片展示样式（引擎按 Legado imageStyle 归一：FULL 整宽 / SINGLE 单图逐屏 / TEXT 占位 / DEFAULT 跟随）
const comicStyle = computed(() => (r.chapter?.imageStyle ?? 'FULL').toUpperCase());
const showImages = computed(() => comicStyle.value !== 'TEXT');

// 防盗链代理：直连失败/需 Referer 的媒体走服务端 /api/proxy（带 Referer+UA 拉取）
const proxied = (u: string, ref?: string) =>
  `/api/proxy?u=${encodeURIComponent(u)}${ref ? `&r=${encodeURIComponent(ref)}` : ''}`;
// 图片二次解密（Legado imageDecode）：浏览器跑不了源 JS，必须带 sid 走服务端解密
const needsDecode = computed(() => r.chapter?.imageDecode === true);
const proxiedDecode = (u: string, cover = false) =>
  `/api/proxy?u=${encodeURIComponent(u)}&sid=${encodeURIComponent(r.sourceId)}${cover ? '&cover=1' : ''}`;
// ⚠️ 图片兜底映射必须按 **图片 URL** 索引，不能按数组下标：
// 按下标时换章/换书后旧下标仍命中上一章（甚至另一本漫画）的代理 URL →
// 「新章节显示旧图片、新图只能追加在后面」的串位 bug。
const imgOverride = ref<Record<string, string>>({});
const srcOf = (p: string) => imgOverride.value[p] ?? (needsDecode.value ? proxiedDecode(p) : p);
function onImgError(p: string, ev: Event) {
  if (!imgOverride.value[p]) {
    imgOverride.value[p] = proxied(p); // 首次失败 → 走代理重试
  } else {
    (ev.target as HTMLImageElement).style.visibility = 'hidden';
  }
}

// 换章后滚动容器回到顶部（否则新章内容从上次的滚动位置开始 → 看起来像「新图接在旧图后面」）
const bodyEl = ref<HTMLElement | null>(null);
watch(
  () => r.chapter,
  () => {
    if (bodyEl.value) bodyEl.value.scrollTop = 0;
  },
);
// 媒体模式：音频/视频/文件类书源，章节即一个媒体直链
const isMedia = computed(() => ['audio', 'video', 'file'].includes(r.detail?.kind ?? ''));

// 翻页快捷键（浮层打开时生效）：←/→ 上下章、空格/PageDown 下一章、Esc 关闭、+/- 字号
function onKey(e: KeyboardEvent) {
  if (!r.open) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const lastIdx = (r.detail?.chapters?.length ?? 0) - 1;
  switch (e.key) {
    case 'ArrowLeft':
    case 'PageUp':
      if (r.chapter && r.chapterIdx > 0) { e.preventDefault(); r.chOffset(-1); }
      break;
    case 'ArrowRight':
    case 'PageDown':
    case ' ':
      if (r.chapter && r.chapterIdx < lastIdx) { e.preventDefault(); r.chOffset(1); }
      break;
    case 'Escape':
      e.preventDefault();
      if (r.chapter) r.reset();
      else r.close();
      break;
    case '+':
    case '=':
      if (r.chapter) { e.preventDefault(); r.setFont(Math.min(26, r.readerFont + 1)); }
      break;
    case '-':
    case '_':
      if (r.chapter) { e.preventDefault(); r.setFont(Math.max(12, r.readerFont - 1)); }
      break;
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="se-mask" v-if="r.open" @click.self="r.close()">
    <div class="se-panel">
      <div class="se-head">
        <strong>{{ r.detail?.title || (r.detailLoading ? '加载中…' : '详情') }}</strong>
        <span class="se-kind" v-if="r.detail?.subtitle || r.detail?.author">{{ r.detail?.subtitle || r.detail?.author }}</span>
        <button class="btn mini" @click="r.toggleShelf()">{{ r.inCurrentShelf ? '移出书架' : '加入书架' }}</button>
        <button class="btn mini" @click="r.openSwitch()">换源</button>
        <span style="flex: 1"></span>
        <button class="btn mini" v-if="r.chapter" @click="r.reset()">返回目录</button>
        <button class="btn mini" @click="r.close()">关闭</button>
      </div>
      <div class="se-body" ref="bodyEl">
        <div v-if="r.detailErr" class="err-text" style="margin-bottom: 8px">{{ r.detailErr }}</div>

        <!-- 正文 -->
        <template v-if="r.chapter">
          <div class="rd-toolbar">
            <button class="btn mini" :disabled="r.chapterIdx <= 0" @click="r.chOffset(-1)">上一章</button>
            <button class="btn mini" @click="r.setFont(Math.max(12, r.readerFont - 1))">A-</button>
            <button class="btn mini" @click="r.setFont(Math.min(26, r.readerFont + 1))">A+</button>
            <button class="btn mini" @click="r.setTheme(r.readerTheme === 'dark' ? 'sepia' : 'dark')">
              {{ r.readerTheme === 'dark' ? '☀ 日间' : '🌙 夜间' }}
            </button>
            <span class="rd-pos">{{ r.chapterIdx + 1 }} / {{ r.detail?.chapters?.length ?? 0 }}</span>
            <button class="btn mini" :disabled="r.chapterIdx >= (r.detail?.chapters?.length ?? 0) - 1" @click="r.chOffset(1)" title="快捷键 →">下一章 →</button>
          </div>
          <h3 class="rd-chapter">{{ r.chapter.title }}</h3>
          <div v-if="isMedia" class="rd-media">
            <audio
              v-if="r.detail?.kind === 'audio' && r.chapter.media?.url"
              controls
              :src="r.chapter.media.headers ? proxied(r.chapter.media.url, r.chapter.media.headers['Referer']) : r.chapter.media.url"
              style="width: 100%"
            ></audio>
            <video
              v-else-if="r.detail?.kind === 'video' && r.chapter.media?.url"
              controls
              :src="r.chapter.media.headers ? proxied(r.chapter.media.url, r.chapter.media.headers['Referer']) : r.chapter.media.url"
              style="width: 100%; max-height: 60vh"
            ></video>
            <a
              v-else-if="r.chapter.media?.url"
              class="btn" :href="r.chapter.media.url" target="_blank" rel="noopener"
            >下载 / 打开文件</a>
            <p v-else class="err-text">未取到媒体地址</p>
            <details v-if="r.chapter.subContent" class="rd-sub">
              <summary>{{ r.detail?.kind === 'video' ? '弹幕' : '歌词 / 附加内容' }}</summary>
              <pre class="rd-sub-body">{{ r.chapter.subContent }}</pre>
            </details>
            <p class="rd-chapter" style="margin-top: 10px">{{ r.chapter.title }}</p>
          </div>
          <div v-else-if="isComic" class="rd-content rd-comic" :class="{ single: comicStyle === 'SINGLE' }">
            <template v-if="showImages">
              <img
                v-for="(p, i) in r.chapter.paragraphs" :key="p + '#' + i" :src="srcOf(p)" loading="lazy" alt=""
                @error="onImgError(p, $event)"
              />
            </template>
            <!-- imageStyle=TEXT：不加载图片，仅按文本占位（对齐 Legado imgStyleText） -->
            <p v-else v-for="(p, i) in r.chapter.paragraphs" :key="'t' + i" class="rd-imgtext">[图] {{ p }}</p>
            <p v-if="!r.chapter.paragraphs?.length" class="err-text">本话图片加载为空</p>
          </div>
          <div v-else class="rd-content" :class="'rd-' + r.readerTheme" :style="{ fontSize: r.readerFont + 'px' }">
            <p v-for="(p, i) in r.chapter.paragraphs" :key="i">{{ p }}</p>
            <!-- 副内容（ContentRule.subContent）：歌词 / 弹幕 / 附加段落 -->
            <details v-if="r.chapter.subContent" class="rd-sub">
              <summary>附加内容</summary>
              <pre class="rd-sub-body">{{ r.chapter.subContent }}</pre>
            </details>
          </div>

          <!-- 底部翻章栏：漫画/长文滚到底后无需再回顶部找按钮 -->
          <div class="rd-toolbar rd-toolbar-bottom">
            <button class="btn mini" :disabled="r.chapterIdx <= 0" @click="r.chOffset(-1)">← 上一章</button>
            <span class="rd-pos">{{ r.chapterIdx + 1 }} / {{ r.detail?.chapters?.length ?? 0 }}</span>
            <button
              class="btn mini"
              :disabled="r.chapterIdx >= (r.detail?.chapters?.length ?? 0) - 1"
              @click="r.chOffset(1)"
            >下一章 →</button>
          </div>
        </template>

        <!-- 详情 + 目录 -->
        <template v-else-if="r.detail">
          <div class="rd-head">
            <img
              v-if="r.detail.cover"
              :src="r.detail.coverDecode ? proxiedDecode(r.detail.cover, true) : r.detail.cover"
              class="rd-cover" alt=""
              @error="($event.target as HTMLImageElement).style.display = 'none'"
            />
            <div style="min-width: 0">
              <div class="rd-title">{{ r.detail.title }}</div>
              <div class="sub" v-if="r.detail.subtitle || r.detail.author">{{ r.detail.subtitle || r.detail.author }}</div>
              <div class="meta-grid" v-if="r.detail.meta && Object.keys(r.detail.meta).length">
                <span v-for="(v, k) in r.detail.meta" :key="k" class="meta-item" v-show="v"><b>{{ k }}</b>{{ v }}</span>
              </div>
              <div class="tag-row" v-if="r.detail.tags && r.detail.tags.length">
                <span v-for="t in r.detail.tags" :key="t" class="tag">{{ t }}</span>
              </div>
              <!-- 简介：引擎契约字段是 summary（历史别名 intro）——曾经只读 intro → 简介永不显示。
                   渲染交给 RichIntro：普通简介走「纯文本 + pre-wrap」（保住 formatIntro 还原的换行，⑤）；
                   以 `<useweb>`/`<usehtml>` 开头的富文本走沙箱 iframe（对齐 Legado 的 WebView，②）。 -->
              <RichIntro v-if="r.detail.summary || r.detail.intro" :text="r.detail.summary || r.detail.intro" />
            </div>
          </div>
          <h3 class="rd-chapter">目录（{{ r.detail.chapters?.length ?? 0 }} 章）</h3>
          <div class="rd-toc">
            <template v-for="(ch, i) in r.detail.chapters" :key="i">
              <!-- 卷标题行（TocRule.isVolume）：分节标题，无正文页 -->
              <div v-if="ch.isVolume" class="rd-ch rd-vol">{{ ch.title }}</div>
              <button
                v-else class="rd-ch" :class="{ 'is-cur': r.chapterIdx === i }"
                :disabled="r.contentLoading" @click="r.openChapter(ch)"
              >
                <span class="t">{{ ch.title }}</span>
                <span v-if="ch.tag" class="tag">{{ ch.tag }}</span>
                <span v-if="ch.isVip" class="badge vip">VIP</span>
                <span v-if="ch.isPay" class="badge pay">付费</span>
              </button>
            </template>
          </div>
        </template>

        <div v-if="r.contentLoading || r.detailLoading" class="empty">加载中…</div>

        <!-- 换源面板 -->
        <div v-if="r.switchOpen" class="switch-panel">
          <h3 class="rd-chapter">换源（{{ r.switchResults.length }} 个结果）</h3>
          <div v-if="r.switching" class="empty">搜索中…</div>
          <div v-for="(s, i) in r.switchResults" :key="i" class="sw-item" @click="r.switchTo(s)">
            {{ s.title }} <span class="sw-src">{{ s.sourceId.slice(0, 40) }}</span>
          </div>
          <div v-if="!r.switching && !r.switchResults.length" class="empty">没有其它源的版本</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.se-mask {
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(0, 0, 0, 0.6);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 4vh 16px;
}
.se-panel {
  width: min(920px, 100%); max-height: 92vh;
  display: flex; flex-direction: column;
  background: var(--bg-1); border: 1px solid var(--border-strong);
  border-radius: var(--r); box-shadow: var(--shadow);
  animation: fadein 0.18s ease;
}
.se-head {
  display: flex; gap: 8px; align-items: center;
  padding: 12px 16px; border-bottom: 1px solid var(--border);
}
.se-head strong { font-size: 15px; }
.se-kind { font-size: 12px; color: var(--muted); }
.se-body { padding: 14px 18px; overflow: auto; }
.rd-head { display: flex; gap: 14px; margin-bottom: 12px; }
.rd-title { font-weight: 700; font-size: 17px; }
.sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
/* 简介的样式已移入 RichIntro（需要 pre-wrap 与 iframe 两种形态）；本类不再使用 */

.meta-grid { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 6px; }
.meta-item { font-size: 12px; color: var(--muted); }
.meta-item b { color: var(--faint); margin-right: 4px; font-weight: 500; }
.rd-cover { width: 96px; height: 130px; object-fit: cover; border-radius: 8px; background: var(--bg3); flex: none; }
.rd-chapter { font-size: 13px; color: var(--muted); margin: 14px 0 8px; }
.rd-toolbar { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; flex-wrap: wrap; }
.rd-toolbar-bottom { margin: 16px 0 4px; padding-top: 12px; border-top: 1px solid var(--border); }
.rd-pos { font-size: 12px; color: var(--faint); margin: 0 auto; font-family: var(--mono); }
.rd-content { line-height: 1.9; }
.rd-ch.rd-vol { color: var(--muted, #8a8f98); font-weight: 600; text-align: left; cursor: default; background: transparent; border-left: 3px solid var(--line, #2a2d34); padding: 6px 8px; }
.rd-ch .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rd-ch .tag { color: var(--muted, #8a8f98); font-size: 11px; margin-left: 6px; }
.rd-ch .badge { font-size: 10px; padding: 0 4px; border-radius: 3px; margin-left: 4px; }
.rd-ch .badge.vip { background: #b8860b; color: #fff; }
.rd-ch .badge.pay { background: #a33; color: #fff; }
.rd-ch.is-cur { outline: 1px solid var(--accent, #4c8bf5); }
.rd-sub { margin-top: 14px; opacity: .85; }
.rd-sub summary { cursor: pointer; font-size: 12px; }
.rd-sub-body { white-space: pre-wrap; font-size: .9em; line-height: 1.7; }
.rd-media { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
/* gap:0 + 图片 display:block —— 逐图之间不留任何细缝（此前 2px 会看到一条线） */
.rd-comic { display: flex; flex-direction: column; gap: 0; line-height: 0; font-size: 0; }
/* SINGLE：一屏一张图（滚动吸附，对齐 Legado imgStyleSingle） */
.rd-comic.single { scroll-snap-type: y mandatory; }
.rd-comic.single img { min-height: 92vh; object-fit: contain; scroll-snap-align: start; }
.rd-imgtext { opacity: .7; word-break: break-all; }
.rd-comic img { width: 100%; height: auto; display: block; background: #111; min-height: 60px; vertical-align: top; }
.rd-dark { color: var(--text-0); }
.rd-sepia { color: #5b4636; background: #f4ecd8; border-radius: 8px; padding: 16px; }
.rd-content p { margin: 0 0 14px; text-indent: 2em; }
.rd-toc { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px; max-height: 46vh; overflow: auto; }
.rd-ch {
  text-align: left; font-size: 13px; cursor: pointer;
  background: var(--bg2); color: var(--text-1);
  border: 1px solid var(--border); border-radius: 6px; padding: 7px 10px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rd-ch:hover:not(:disabled) { border-color: var(--acc-dim); color: var(--text-0); }
.rd-ch:disabled { opacity: 0.6; }
.switch-panel { background: var(--bg-0); border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin-top: 10px; max-height: 40vh; overflow: auto; }
.sw-item { padding: 6px 8px; font-size: 13px; color: var(--text-1); cursor: pointer; border-bottom: 1px solid var(--border); border-radius: 6px; }
.sw-item:hover { background: var(--bg3); }
.sw-src { color: var(--faint); font-size: 11px; margin-left: 8px; font-family: var(--mono); }
</style>
