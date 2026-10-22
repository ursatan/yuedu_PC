<script setup lang="ts">
/**
 * `#568` **P3 站点定制编辑器**（per-site CSS / JS / 阅读模式）。
 *
 * 入口：阅读器标题栏「🎨 定制」· 应用内浏览器工具条「🎨 定制」。
 * 配置落**本地独立文件**（`data/site-customize.json`，按域名）——用户 2026-10-22 拍板，
 * 不进书源定义（源要能干净导入导出、升级不覆盖定制）。
 *
 * 交互纪律：只通过「关闭 / ESC」退出（与本仓浮层约定一致，点浮层外不关）。
 *
 * ⚠️ 示例按钮填的是**保守通用选择器**（`[class*=ad]` 这类）：真实站点 class 名千奇百怪，
 *    用户按站点微调即可；示例只用来「一眼看到生效」，不是万能规则。
 */
import { computed, ref, watch } from 'vue';
import type { SiteCustomize } from '@yuedu/core/site-customize';
import { hostOfUrl } from '@yuedu/core/site-customize';
import { removeSiteCustomize, saveSiteCustomize } from '../site-customize';

const props = defineProps<{
  /** 当前页面地址（决定默认域名） */
  url: string;
  /** 已命中的配置（可空） */
  current?: SiteCustomize | null;
  /** 标题（哪个页面在定制） */
  title?: string;
}>();
const emit = defineEmits<{ close: []; saved: [SiteCustomize | null] }>();

const host = ref('');
const css = ref('');
const js = ref('');
const readerMode = ref(false);
const busy = ref(false);
const err = ref('');

watch(
  () => [props.url, props.current] as const,
  () => {
    const cfg = props.current ?? null;
    host.value = cfg?.host || hostOfUrl(props.url);
    css.value = cfg?.css ?? '';
    js.value = cfg?.js ?? '';
    readerMode.value = cfg?.readerMode === true;
    err.value = '';
  },
  { immediate: true },
);

const canSave = computed(() => hostOfUrl(`https://${host.value.replace(/^\*\./, '')}`) !== '' && !busy.value);

/** 示例：去广告 / 暗色 / 正文排版。只填 CSS，不动用户已写的 JS。 */
const PRESETS: Array<{ label: string; css: string }> = [
  {
    label: '去广告',
    css: `/* 通用去广告（示例）：按 class/id 关键词隐藏常见广告位 */\n` +
      `[class*="ad-"], [class*="ads"], [id*="ad-"], [id*="ads"],\n` +
      `[class*="banner"], [class*="popup"], [class*="float-ad"] {\n  display: none !important;\n}`,
  },
  {
    label: '暗色',
    css: `/* 通用暗色（示例）：整页反色偏柔，图片保持原样 */\n` +
      `html, body { background: #17191c !important; color: #d7dbe0 !important; }\n` +
      `article, main, .content { background: transparent !important; color: inherit !important; }\n` +
      `a { color: #7fb2ff !important; }\n` +
      `img, video { opacity: .92; }`,
  },
  {
    label: '正文排版',
    css: `/* 阅读排版（示例）：限制行宽、放大字号、行高舒适 */\n` +
      `article, main, .content, .post-content {\n  max-width: 42em !important; margin: 0 auto !important;\n  font-size: 18px !important; line-height: 1.85 !important;\n}\n` +
      `article img, main img { max-width: 100% !important; height: auto !important; }`,
  },
];

function applyPreset(i: number): void {
  const p = PRESETS[i];
  if (!p) return;
  css.value = css.value.trim() ? `${css.value}\n\n${p.css}` : p.css;
}

async function onSave(): Promise<void> {
  if (!canSave.value) {
    err.value = '域名格式不对：只填域名（如 example.com）或通配符（*.example.com）';
    return;
  }
  busy.value = true;
  err.value = '';
  try {
    const item = await saveSiteCustomize({
      host: host.value,
      css: css.value,
      js: js.value,
      readerMode: readerMode.value,
    });
    emit('saved', item);
    emit('close');
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

async function onReset(): Promise<void> {
  if (!host.value) return;
  busy.value = true;
  try {
    await removeSiteCustomize(host.value);
    emit('saved', null);
    emit('close');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="sc-mask" @keydown.esc="emit('close')">
    <div class="sc-dlg" role="dialog" aria-modal="true" data-site-customize-dlg>
      <div class="sc-head">
        <strong>🎨 站点定制</strong>
        <span class="sc-sub">{{ title || url }}</span>
        <span style="flex: 1"></span>
        <button class="btn mini" data-sc-close @click="emit('close')">关闭</button>
      </div>

      <div class="sc-body">
        <label class="sc-row">
          <span class="sc-label">域名</span>
          <input v-model="host" class="sc-input" data-sc-host spellcheck="false" placeholder="example.com 或 *.example.com" />
        </label>
        <p class="sc-hint">裸域名同时作用于其子域；`*.example.com` 只作用于子域。配置只存本地。</p>

        <div class="sc-row sc-row-top">
          <span class="sc-label">CSS</span>
          <textarea v-model="css" class="sc-area" data-sc-css spellcheck="false" placeholder="/* 注入到该站页面的样式 */"></textarea>
        </div>
        <div class="sc-presets">
          <span class="sc-hint">示例：</span>
          <button v-for="(p, i) in PRESETS" :key="p.label" class="btn mini" :data-sc-preset="p.label" @click="applyPreset(i)">{{ p.label }}</button>
        </div>

        <div class="sc-row sc-row-top">
          <span class="sc-label">JS</span>
          <textarea v-model="js" class="sc-area sc-area-sm" data-sc-js spellcheck="false" placeholder="// 在页面里执行（沙箱 iframe，无 Node 权限）"></textarea>
        </div>

        <label class="sc-check">
          <input v-model="readerMode" type="checkbox" data-sc-readermode />
          <span>阅读模式：自动抽正文（去导航/侧栏/广告后重排）</span>
        </label>
        <p class="sc-hint">阅读模式当前只作用于「网页即正文」会话；书籍正文暂不启用（已挂账）。</p>

        <p v-if="err" class="sc-err" data-sc-err>{{ err }}</p>
      </div>

      <div class="sc-foot">
        <button class="btn mini" :disabled="busy" data-sc-reset @click="onReset()">恢复默认（删除该站配置）</button>
        <span style="flex: 1"></span>
        <button class="btn mini primary" :disabled="!canSave" data-sc-save @click="onSave()">{{ busy ? '保存中…' : '保存' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sc-mask {
  position: fixed; inset: 0; z-index: 1300; background: rgba(0, 0, 0, 0.5);
  display: flex; align-items: flex-start; justify-content: center; padding: 6vh 16px;
}
.sc-dlg {
  width: min(680px, 96vw); max-height: 88vh; display: flex; flex-direction: column;
  background: var(--bg-1); border: 1px solid var(--border-strong); border-radius: var(--r); box-shadow: var(--shadow);
}
.sc-head { display: flex; gap: 10px; align-items: center; padding: 12px 14px; border-bottom: 1px solid var(--border); }
.sc-sub { font-size: 12px; color: var(--text-2); max-width: 46%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-body { padding: 12px 14px; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
.sc-row { display: flex; gap: 10px; align-items: center; }
.sc-row-top { align-items: flex-start; }
.sc-label { width: 4.5em; flex: none; font-size: 12px; color: var(--text-2); padding-top: 6px; }
.sc-input {
  flex: 1; min-width: 0; padding: 6px 8px; background: var(--bg-0); color: var(--text-0);
  border: 1px solid var(--border-strong); border-radius: 6px; font-family: ui-monospace, monospace; font-size: 13px;
}
.sc-area {
  flex: 1; min-width: 0; min-height: 180px; resize: vertical; padding: 8px; background: var(--bg-0); color: var(--text-0);
  border: 1px solid var(--border-strong); border-radius: 6px; font-family: ui-monospace, monospace; font-size: 13px; line-height: 1.6;
}
.sc-area-sm { min-height: 90px; }
.sc-presets { display: flex; gap: 6px; align-items: center; padding-left: calc(4.5em + 10px); flex-wrap: wrap; }
.sc-check { display: flex; gap: 8px; align-items: center; font-size: 13px; }
.sc-hint { margin: 0; font-size: 12px; color: var(--text-2); }
.sc-err { margin: 0; font-size: 12px; color: var(--danger, #f66); }
.sc-foot { display: flex; gap: 8px; align-items: center; padding: 10px 14px; border-top: 1px solid var(--border); }
</style>
