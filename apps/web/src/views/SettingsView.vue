<script setup lang="ts">
import { useSourcesStore } from '../stores/sources';
import { useReaderStore } from '../stores/reader';
// `#145`：主题 4 档（取值与文案照抄上游 arrays.xml 的 theme_mode）
import { READER_THEME_MODES as THEME_MODES } from '../styles/reader-theme';
// `#163`：界面主题（内置壁纸预设 + 给 <input type=color> 的 6 位归一）
import { WALLPAPER_PRESETS, toRrGgBb } from '../styles/ui-theme';
// `#206`：主题包的导入/导出（格式与校验见 utils/theme-transfer.ts 的上游依据）
import { themeBundleFileName, parseThemeInput } from '../utils/theme-transfer';
import { UI_THEME_PRESETS } from '@yuedu/core/contract';
// `#144`：用户全局净化（替换）规则面板
import ReplaceRulesPanel from '../components/ReplaceRulesPanel.vue';
// `#201`：用户数据导出/导入（导入后要重新对齐这些 store）
import { useReplaceRulesStore } from '../stores/replaceRules';
import { useDictStore } from '../stores/dict';
import { getSnapshot, importSnapshot } from '../user-data';
import type { ImportResult } from '@yuedu/core/contract';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const st = useSourcesStore();
const reader = useReaderStore();
const replaceRules = useReplaceRulesStore();
const dict = useDictStore();
const origin = window.location.origin;

/** 当前生效的那套界面主题（响应式：改颜色后这里立刻跟着变） */
const theme = computed(() => reader.uiTheme);
/** 另存命名主题的输入框内容 */
const saveName = ref('');
/** `#206` 主题导入/导出：上一次操作的结果（**如实报告**，不静默） */
const themeXferMsg = ref('');
const themeXferBusy = ref(false);

/**
 * `#206` 导入主题包。
 *
 * ## `exists` 判定为什么这么写
 * `theme-transfer` 的 `probeWallpapers` 要判断「主题里的壁纸路径在本机存不存在」。
 * **浏览器没有同步 fs** ⇒ 传一个保守判定：只对 `data:image` 与 `http(s)` 返回 true，
 * 绝对路径一律判「不存在」⇒ 该主题的壁纸被清成 `null` 并在消息里点名。
 *
 * 后果要说明白：从**别的机器**导进来的主题，若带的是导出者的本机路径，壁纸本来也用不了；
 * 而**自己**备份自己再用时会丢掉自定义壁纸 —— 权衡后选择「宁可干净，不留一个必然失效的路径」
 * （留着的后果是界面背景变空白且没有任何提示）。
 */
function onImportThemesFile(e: Event): void {
  const el = e.target as HTMLInputElement;
  const f = el.files?.[0];
  el.value = ''; // 允许重复选同一个文件
  if (!f) return;
  void (async () => {
    // ★ `#272`：文件内容进对话框的 textarea ⇒ 与「粘贴」走**同一条**预览路径
    //   （宽容解析 parseThemeInput：主题包 / 裸单主题 / 裸数组都认）。
    themeImportText.value = await f.text();
    themeImportOpen.value = true;
  })();
}

/**
 * `#272`（用户 2026-10-04 晚）：主题导入改**对话框**形式（对齐字典导入）——
 * 可粘贴、可选文件，两种来源都进同一条预览（解析条数、新增/重复/错误），确认才导入。
 * 解析 = `parseThemeInput`（宽容：主题包外壳 / 裸单主题 / 裸数组；备份文件仍明确拦下），
 * 与确认导入用的 `importThemeRules` 共享解析结果 ⇒ 「预览说几套，导入就进几套」。
 */
const themeImportOpen = ref(false);
const themeImportText = ref('');
const themeImportParsed = computed(() =>
  themeImportText.value.trim() ? parseThemeInput(themeImportText.value) : null,
);
/** 重复 = 与现有命名主题同名（与「覆盖后同名归一」同一判定） */
const themeImportDupNames = computed(() => {
  if (!themeImportParsed.value) return new Set<string>();
  const names = new Set(reader.prefs.uiThemes.map((t) => t.themeName));
  return new Set(themeImportParsed.value.valid.filter((t) => names.has(t.themeName)).map((t) => t.themeName));
});
const themeImportable = computed(() => {
  const p = themeImportParsed.value;
  if (!p) return 0;
  return themePreviewMode.value === 'keepExisting'
    ? p.valid.length - themeImportDupNames.value.size
    : p.valid.length;
});
function openThemeImport(): void {
  themeImportText.value = '';
  themeImportOpen.value = true;
}
function cancelThemeImport(): void {
  themeImportOpen.value = false;
  themeImportText.value = '';
}
function confirmThemeImport(): void {
  const p = themeImportParsed.value;
  if (!p || !p.valid.length) return;
  themeXferBusy.value = true;
  void (async () => {
    try {
      const r = reader.importThemeRules(
        p.valid,
        themePreviewMode.value,
        (path) => /^data:image|^https?:/i.test(path),
        p.rejected,
      );
      const parts: string[] = [];
      if (r.error) {
        themeXferMsg.value = '导入失败：' + r.error;
        window.alert(themeXferMsg.value);
        return;
      }
      parts.push(`已导入 ${r.imported} 套`);
      if (r.rejected.length) {
        parts.push(`丢弃 ${r.rejected.length} 条（${r.rejected.map((x) => `第 ${x.index + 1} 条：${x.reason}`).join('；')}）`);
      }
      if (r.wallpaperDropped.length) {
        parts.push(`有 ${r.wallpaperDropped.length} 套的壁纸指向本机不存在的文件，已清空（${r.wallpaperDropped.join('、')}）`);
      }
      themeXferMsg.value = parts.join('；');
      cancelThemeImport();
    } catch (err) {
      themeXferMsg.value = '导入失败：' + (err instanceof Error ? err.message : String(err));
      window.alert(themeXferMsg.value);
    } finally {
      themeXferBusy.value = false;
    }
  })();
}

/** `#272` 重复处理：merge = 同名覆盖；keepExisting = 同名跳过（`importThemeRules` 原生两种模式） */
const themePreviewMode = ref<'merge' | 'keepExisting'>('merge');

/** `#271`：主题下拉（自定义，每项带 ✕）—— 当前生效主题与内置 5 套不可删 */
const themeDdOpen = ref(false);
const builtinThemeNames = computed(() => new Set(UI_THEME_PRESETS.map((t) => t.themeName)));
function onPickUiTheme(name: string): void {
  reader.applyUiTheme(name);
}
function removeThemeItem(name: string): void {
  if (!confirm(`删除命名主题「${name}」？（当前生效的样式不受影响）`)) return;
  reader.deleteUiTheme(name);
  themeXferMsg.value = `已删除主题「${name}」`;
}
/** 点击面板其它位置收起主题下拉 */
function onDocClickCloseThemeDd(): void {
  themeDdOpen.value = false;
}
onMounted(() => document.addEventListener('click', onDocClickCloseThemeDd));
onBeforeUnmount(() => document.removeEventListener('click', onDocClickCloseThemeDd));

/**
 * `#206` 导出主题包。
 * @param onlyCurrent 只导当前生效的这一套（否则导全部命名主题）
 */
function doExportThemes(onlyCurrent: boolean): void {
  themeXferBusy.value = true;
  try {
    const text = onlyCurrent ? reader.exportCurrentUiThemeText() : reader.exportUiThemesText();
    const n = onlyCurrent ? 1 : reader.prefs.uiThemes.length;
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = themeBundleFileName();
    a.click();
    URL.revokeObjectURL(url);
    themeXferMsg.value = `已导出 ${n} 套主题`;
  } catch (e) {
    themeXferMsg.value = '导出失败：' + (e instanceof Error ? e.message : String(e));
    window.alert(themeXferMsg.value);
  } finally {
    themeXferBusy.value = false;
  }
}

/** 本机图片 → data URL。⚠️ 上限 400KB：偏好是一个 JSON 对象（localStorage 5MB + 服务端同步），
 *  塞一张几 MB 的原图进去会把整个 prefs 拖垮 —— 截断是**有意**的，不是偷懒。 */
function onWallpaperFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 400 * 1024) {
    window.alert('图片超过 400KB —— 请压缩后再选（偏好数据会跟着服务端同步，不能太大）');
    (e.target as HTMLInputElement).value = '';
    return;
  }
  const fr = new FileReader();
  fr.onload = () => reader.patchUiTheme({ backgroundImgPath: String(fr.result) });
  fr.readAsDataURL(f);
}

const SECTIONS = [
  { id: 'appearance', name: '外观' },
  { id: 'reading', name: '阅读' },
  // `#144`：用户全局净化规则（端点与契约早就封好，本轮才接上界面与引擎应用点）
  { id: 'purify', name: '净化' },
  { id: 'playback', name: '播放' },
  { id: 'network', name: '服务与网络' },
  { id: 'backup', name: '数据备份' },
  { id: 'about', name: '关于' },
];
const section = ref('appearance');
function go(s: string) {
  section.value = s;
}

const serverOk = ref<boolean | null>(null);
async function ping() {
  try {
    const r = await fetch('/api/engines', { signal: AbortSignal.timeout(4000) });
    serverOk.value = r.ok;
  } catch {
    serverOk.value = false;
  }
}
onMounted(async () => {
  void st.loadMeta();
  void ping();
});

function clearWatch() {
  if (!confirm('清空观影历史？')) return;
  reader.watchHistory.length = 0;
  localStorage.removeItem('yuedu-watch-history');
}
function clearShelf() {
  if (!confirm('清空整个书架（含影视收藏）？')) return;
  reader.shelf.length = 0;
  reader.saveShelf();
}
/* ---- `#201` 用户数据导出 / 导入 ---- */

/** 导出时是否带目录（体积换便利：目录能省一次「刷新目录」，不带则文件很小） */
const exportWithChapters = ref(false);
const fileEl = ref<HTMLInputElement | null>(null);
const busy = ref<'' | 'export' | 'import'>('');
/** 已选文件解析出的快照（确认导入前先让用户看清「要导入什么」） */
const pending = ref<Record<string, unknown> | null>(null);
const pendingSummary = ref('');
const overwrite = ref(false);
const importHint = ref('选择由「导出用户数据」生成的 JSON；默认只补新增 —— 不覆盖、不删除任何现有数据');
const importResultText = ref('');

const n = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** 粗略清点快照内容（**不是**权威统计，只为「导入前让人看清」） */
function summarize(j: Record<string, unknown>): string {
  const chs = (j['chapters'] ?? {}) as Record<string, unknown>;
  const chCount = Object.values(chs).reduce<number>((a, v) => a + n(v), 0);
  const parts = [
    `书架 ${n(j['books'])}`,
    ...(chCount ? [`目录 ${chCount}（${Object.keys(chs).length} 本）`] : []),
    `书签 ${n(j['bookmarks'])}`,
    `划线 ${n(j['highlights'])}`,
    `净化 ${n(j['replaceRules'])}`,
    `字典 ${n(j['dictRules'])}`,
    `分组 ${n(j['bookGroups'])}`,
    `阅读记录 ${n(j['readRecords'])}`,
    ...(j['prefs'] ? ['含偏好'] : []),
  ];
  return parts.join(' · ');
}

function fmtCounts(label: string, c: { added: number; updated: number; kept: number; skipped: number }): string {
  const bits = [`新增 ${c.added}`];
  if (c.updated) bits.push(`改动 ${c.updated}`);
  if (c.kept) bits.push(`保留 ${c.kept}`);
  if (c.skipped) bits.push(`跳过 ${c.skipped}`);
  return `${label} ${bits.join('/')}`;
}

function fmtResult(r: ImportResult): string {
  const prefsTxt =
    r.prefs.policy === 'none'
      ? '偏好 未提供'
      : `偏好 ${r.prefs.policy === 'overwrite' ? '已覆盖' : '填充默认项'} ${r.prefs.fields}`;
  return [
    fmtCounts('书架', r.books),
    fmtCounts('目录', r.chapters),
    fmtCounts('书签', r.bookmarks),
    fmtCounts('划线', r.highlights),
    fmtCounts('净化', r.replaceRules),
    fmtCounts('字典', r.dictRules),
    fmtCounts('分组', r.bookGroups),
    fmtCounts('阅读记录', r.readRecords),
    prefsTxt,
  ].join(' · ');
}

async function doExport() {
  busy.value = 'export';
  try {
    const snap = await getSnapshot(exportWithChapters.value);
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yuedu-userdata-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    importHint.value = `已导出（${summarize(snap as Record<string, unknown>)}）`;
  } catch (e) {
    window.alert('导出失败：' + (e instanceof Error ? e.message : String(e)));
  } finally {
    busy.value = '';
  }
}

async function onPickFile(e: Event) {
  const el = e.target as HTMLInputElement;
  const f = el.files?.[0];
  el.value = ''; // 允许重复选同一个文件
  if (!f) return;
  try {
    const j = JSON.parse(await f.text()) as unknown;
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('不是快照对象（顶层应为 JSON 对象）');
    pending.value = j as Record<string, unknown>;
    pendingSummary.value = `${summarize(pending.value)} · 文件 ${(f.size / 1024).toFixed(0)} KB`;
    importResultText.value = '';
  } catch (err) {
    pending.value = null;
    pendingSummary.value = '';
    window.alert('解析失败：' + (err instanceof Error ? err.message : String(err)));
  }
}

async function doImport() {
  const snap = pending.value;
  if (!snap) return;
  if (overwrite.value && !window.confirm('「覆盖同名项」会用备份里的内容替换服务端上主键相同的条目（仍不会删除任何数据）。继续？')) return;
  busy.value = 'import';
  try {
    const r = await importSnapshot(snap, overwrite.value);
    importResultText.value = `${r.mode === 'overwrite' ? '覆盖' : '合并'}完成（${r.elapsedMs}ms）：${fmtResult(r.result)}`;
    pending.value = null;
    pendingSummary.value = '';
    importHint.value = '导入完成 —— 已重新从服务端加载界面数据';
    await refreshAfterImport();
  } catch (e) {
    window.alert('导入失败：' + (e instanceof Error ? e.message : String(e)));
  } finally {
    busy.value = '';
  }
}

/**
 * 导入后重新对齐 —— 与 `main.ts` 启动时那份清单**同一组** hydrate。
 * 不刷新页面：hydrate 本身就是「把服务端数据拉回本地缓存」，够用且不打断操作。
 */
async function refreshAfterImport() {
  const rs = await Promise.allSettled([
    reader.hydrateGroups(),
    reader.hydrateShelf(),
    reader.hydrateBookmarks(),
    reader.hydrateHighlights(),
    reader.hydratePrefs(),
    replaceRules.hydrate(),
    dict.hydrate(),
  ]);
  for (const r of rs) if (r.status === 'rejected') console.warn('[settings] 导入后对齐失败：', r.reason);
  void st.loadMeta();
}

function exportCookies() {
  const a = document.createElement('a');
  a.href = '/api/sources/export?filter=all&kind=legado';
  a.download = '';
  a.click();
}
</script>

<template>
  <div class="settings-layout">
    <!-- 左：分区导航 -->
    <div class="card settings-nav">
      <div
        v-for="s in SECTIONS" :key="s.id"
        class="settings-nav-item" :class="{ on: section === s.id }"
        @click="go(s.id)"
      >{{ s.name }}</div>
    </div>

    <!-- 右：分区内容 -->
    <div class="card settings-content">
      <!-- 外观 -->
      <template v-if="section === 'appearance'">
        <h3>外观</h3>
        <div class="sh-sub">
          `#163` 界面主题 —— 对齐 Legado 的 `ThemeConfig`（不是「主题模式」：模式在下面单独一档，
          它决定**用日间槽还是夜间槽**的颜色）。
        </div>

        <!-- 主题模式（`#145` 从「阅读」分区挪过来：它是外观概念，同时决定正文配色与界面日/夜槽） -->
        <div class="setting-row">
          <div class="setting-info">
            <b>主题模式</b><span>照抄上游 `theme_mode` 4 档；「跟随系统/墨水屏」下墨水屏强制黑白、不取槽</span>
          </div>
          <div class="setting-input">
            <select
              :value="reader.themeMode"
              @change="reader.setThemeMode(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="m in THEME_MODES" :key="m.value" :value="m.value" :title="m.hint">
                {{ m.label }}
              </option>
            </select>
          </div>
        </div>

        <!-- 命名主题：点击应用 -->
        <div class="setting-row">
          <div class="setting-info">
            <b>界面主题</b>
            <span>选择即应用（对应上游「应用主题」：同时把颜色写进对应日夜槽并回写主题模式）；同名另存会覆盖</span>
          </div>
          <div class="setting-input">
            <!--
              `#271`（用户 2026-10-04 晚）：「下拉列表里各主题增加删除功能」。
              原生 `<select>` 的 option 里放不了按钮 ⇒ 换成**自定义下拉**：点击展开主题列表，
              每项「主题名（底色）+ ✕」。规则：
              · 点击主题名 = 选择并应用（原 select 的行为不变）；
              · **当前生效的主题不可删**（正在用）；**内置 5 套不可删**（`UI_THEME_PRESETS`，删除后无法找回）；
              · ✕ 带 confirm 确认。
            -->
            <div class="theme-dd" style="position: relative" data-theme-dd>
              <!-- `#284` 箭头居右：名字居左、▾ 贴右（与筛选组件 sg-btn/fd-btn 同一套布局） -->
              <button class="btn sm theme-dd-btn" @click.stop="themeDdOpen = !themeDdOpen">
                <span class="theme-dd-cur">{{ reader.activeUiThemeName || '选择主题…' }}</span>
                <span class="theme-dd-caret">▾</span>
              </button>
              <div v-if="themeDdOpen" class="theme-dd-list" @click.stop>
                <div
                  v-for="t in reader.prefs.uiThemes" :key="t.themeName"
                  class="theme-dd-item"
                  :class="{ on: t.themeName === reader.activeUiThemeName }"
                  @click="onPickUiTheme(t.themeName); themeDdOpen = false"
                >
                  <span class="theme-dd-name">{{ t.themeName }}（{{ t.backgroundColor }}）</span>
                  <button
                    v-if="t.themeName !== reader.activeUiThemeName && !builtinThemeNames.has(t.themeName)"
                    class="theme-dd-del" title="删除该主题"
                    @click.stop="removeThemeItem(t.themeName)"
                  >✕</button>
                  <span
                    v-else class="theme-dd-lock"
                    :title="t.themeName === reader.activeUiThemeName ? '当前生效的主题不可删除' : '内置主题不可删除'"
                  >🔒</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 当前这套的颜色（直接改槽，不自动进列表） -->
        <div class="setting-row">
          <div class="setting-info">
            <b>颜色</b><span>主色 / 强调色 / 界面底 / 侧栏底（对应上游 `colorPrimary` 等 4 色）</span>
          </div>
          <div class="color-row">
            <label class="color-item"><input type="color" :value="toRrGgBb(theme.primaryColor)" @change="reader.patchUiTheme({ primaryColor: ($event.target as HTMLInputElement).value })" /><span>主色</span></label>
            <label class="color-item"><input type="color" :value="toRrGgBb(theme.accentColor)" @change="reader.patchUiTheme({ accentColor: ($event.target as HTMLInputElement).value })" /><span>强调</span></label>
            <label class="color-item"><input type="color" :value="toRrGgBb(theme.backgroundColor)" @change="reader.patchUiTheme({ backgroundColor: ($event.target as HTMLInputElement).value })" /><span>界面底</span></label>
            <label class="color-item"><input type="color" :value="toRrGgBb(theme.bottomBackground)" @change="reader.patchUiTheme({ bottomBackground: ($event.target as HTMLInputElement).value })" /><span>侧栏底</span></label>
          </div>
        </div>

        <!-- 壁纸 -->
        <div class="setting-row">
          <div class="setting-info">
            <b>壁纸</b><span>内置预设 / 图片 URL / 本机图片（≤400KB，转 data URL 存储）</span>
          </div>
          <div class="setting-input">
            <select :value="theme.backgroundImgPath ?? ''" @change="reader.patchUiTheme({ backgroundImgPath: ($event.target as HTMLSelectElement).value || null })">
              <option v-for="w in WALLPAPER_PRESETS" :key="w.id" :value="w.id">{{ w.label }}</option>
            </select>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>壁纸地址</b><span>http(s) 或 data:image；留空 = 用上面的预设</span></div>
          <div class="setting-input">
            <input
              type="text" placeholder="https://… 或留空"
              :value="/^https?:|^data:image/.test(theme.backgroundImgPath ?? '') ? theme.backgroundImgPath! : ''"
              @change="reader.patchUiTheme({ backgroundImgPath: (($event.target as HTMLInputElement).value || null) })"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>本机图片</b><span>转 data URL 存进偏好（跟着服务端走）</span></div>
          <div class="setting-input"><input type="file" accept="image/*" @change="onWallpaperFile" /></div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>壁纸模糊</b><span>上游 `backgroundImgBlur`，0 = 不模糊</span></div>
          <div class="setting-input">
            <input
              type="number" min="0" max="40" :value="theme.backgroundImgBlur"
              @change="reader.patchUiTheme({ backgroundImgBlur: Number(($event.target as HTMLInputElement).value) })"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>沉浸侧栏</b>
            <span>上游 `transparentNavBar`（导航栏透明）；Web 映射：侧栏/顶栏不铺底色，让壁纸透上来</span>
          </div>
          <div class="switch" :class="{ on: theme.transparentNavBar }" @click="reader.patchUiTheme({ transparentNavBar: !theme.transparentNavBar })"></div>
        </div>

        <!-- 另存 / 删除 -->
        <div class="setting-row">
          <div class="setting-info"><b>保存当前为主题</b><span>同名即覆盖（照抄上游 `addConfig` 的按名替换）</span></div>
          <div class="setting-input" style="display: flex; gap: 6px">
            <input v-model="saveName" type="text" placeholder="主题名" style="width: 110px" />
            <button class="btn sm" :disabled="!saveName.trim()" @click="reader.saveUiThemeAs(saveName); saveName = ''">另存</button>
            <button
              v-if="reader.activeUiThemeName" class="btn sm danger"
              @click="reader.deleteUiTheme(reader.activeUiThemeName)"
            >删除当前</button>
          </div>
        </div>

        <!--
          `#206` **导入 / 导出**。
          上游 `ThemeConfig` 把命名主题存成一个数组（`themeConfig.json`，备份里以
          `themeConfig` 键整体进出 —— `BackupConfig.kt:24,76`），所以导出单元是
          **「全部命名主题」而不是「当前槽」**；另给一枚「只导当前」应付「我只想分享这一套」。
          ★ 导入默认**同名覆盖**（照抄 `addConfigs`，`ThemeConfig.kt:189-205`），
            这样「导出 → 改 → 导回」这个往返可用。
        -->
        <div class="setting-row">
          <div class="setting-info">
            <b>导入 / 导出主题</b>
            <span>导出全部命名主题（<code>.json</code>）；导入走对话框：**粘贴或选文件** → 预览（新增/重复/错误）→ 确认才导入；支持主题包与裸的单 / 多主题数据</span>
          </div>
          <div class="setting-input" style="display: flex; gap: 6px; flex-wrap: wrap">
            <button class="btn sm" :disabled="themeXferBusy" @click="doExportThemes(false)">导出全部</button>
            <button class="btn sm" :disabled="themeXferBusy" @click="doExportThemes(true)">只导当前</button>
            <button class="btn sm" data-theme-import @click="openThemeImport()">导入…</button>
            <span v-if="themeXferMsg" style="align-self: center; font-size: 11px; color: var(--muted)">{{ themeXferMsg }}</span>
          </div>

          <!--
            `#272` 主题导入对话框（用户 2026-10-04 晚：改成**类似字典导入的对话框形式**，
            不是内嵌展开）：可**粘贴**主题数据，也可点「选择文件」；两种来源都走同一条
            预览（解析条数、新增/重复/错误，逐条判定），确认后点「导入 N 套」。
            解析 = `parseThemeInput`（宽容：主题包外壳 / 裸单主题 / 裸多主题数组都认）；
            「重复→跳过 / 覆盖」= `importThemeRules` 的 keepExisting / merge。
          -->
          <div v-if="themeImportOpen" class="mask" style="z-index: 1300" @click.self="cancelThemeImport()">
            <div style="width: min(600px, 94vw); background: var(--bg-1); border: 1px solid var(--border-strong); border-radius: var(--r); padding: 16px; box-shadow: var(--shadow)">
              <h3 style="margin: 0 0 8px">导入主题</h3>
              <p style="margin: 0 0 8px; font-size: 12px; color: var(--muted)">
                粘贴主题数据（单个主题对象、主题数组，或 <code>kind: "yuedu-themes"</code> 的主题包），
                或点「选择文件」—— 两种方式都会先出预览，确认无误再导入。
              </p>
              <textarea
                v-model="themeImportText" rows="8" spellcheck="false"
                style="width: 100%; box-sizing: border-box; padding: 8px; border-radius: 8px; background: var(--bg-3); border: 1px solid var(--line); color: var(--text-0); font-family: var(--mono); font-size: 12px"
                placeholder='[{"themeName":"…","isNightTheme":false,"primaryColor":"#…","accentColor":"#…","backgroundColor":"#…","bottomBackground":"#…","transparentNavBar":false,"backgroundImgPath":null,"backgroundImgBlur":0}]'
              ></textarea>
              <div style="margin-top: 8px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap">
                <label class="btn sm" style="cursor: pointer">
                  选择文件…
                  <input type="file" accept="application/json,.json" style="display: none" @change="onImportThemesFile" />
                </label>
                <span style="font-size: 11px; color: var(--muted)">文件内容会填进上面的输入框，走同一条预览</span>
              </div>

              <!-- 预览：解析条数 / 新增·重复·错误 / 逐条判定 -->
              <div v-if="themeImportParsed && (themeImportText.trim())" class="pv">
                <div v-if="themeImportParsed.error" class="err" style="font-size: 12px; color: var(--red, #ef4444)">{{ themeImportParsed.error }}</div>
                <template v-else>
                  <div style="display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted)">
                    <span>共解析 <b style="font-size: 14px">{{ themeImportParsed.valid.length + themeImportParsed.rejected.length }}</b> 套</span>
                    <span class="green">新增 <b style="font-size: 14px">{{ themeImportParsed.valid.length - themeImportDupNames.size }}</b></span>
                    <span style="color: var(--orange, #d08700)">重复 <b style="font-size: 14px">{{ themeImportDupNames.size }}</b></span>
                    <span style="color: var(--red, #ef4444)">错误 <b style="font-size: 14px">{{ themeImportParsed.rejected.length }}</b></span>
                  </div>
                  <div v-if="themeImportParsed.valid.length" style="margin-top: 8px; max-height: 200px; overflow: auto; border: 1px solid var(--border); border-radius: 6px">
                    <table style="width: 100%; border-collapse: collapse; font-size: 12px">
                      <tbody>
                        <tr v-for="t in themeImportParsed.valid" :key="t.themeName" style="border-bottom: 1px solid var(--border)">
                          <td style="padding: 4px 8px">{{ t.themeName }}</td>
                          <td style="padding: 4px 8px; width: 70px">
                            <span :style="{ color: themeImportDupNames.has(t.themeName) ? 'var(--orange, #d08700)' : 'var(--green, #22c55e)' }">
                              {{ themeImportDupNames.has(t.themeName) ? '重复' : '新增' }}
                            </span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <ul v-if="themeImportParsed.rejected.length" style="margin: 8px 0 0; padding-left: 18px; font-size: 11.5px; color: var(--orange, #d08700); max-height: 90px; overflow: auto">
                    <li v-for="(x, i) in themeImportParsed.rejected.slice(0, 8)" :key="i">第 {{ x.index + 1 }} 套：{{ x.reason }}</li>
                  </ul>
                  <div style="margin-top: 8px; display: flex; gap: 6px; align-items: center; font-size: 12px; color: var(--muted)">
                    <span>重复处理：</span>
                    <button class="chip" :class="{ on: themePreviewMode === 'keepExisting' }" @click="themePreviewMode = 'keepExisting'">重复 → 跳过</button>
                    <button class="chip" :class="{ on: themePreviewMode === 'merge' }" @click="themePreviewMode = 'merge'">重复 → 覆盖</button>
                  </div>
                </template>
              </div>

              <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px">
                <button class="btn sm" @click="cancelThemeImport()">取消</button>
                <button
                  class="btn sm primary" data-theme-import-commit
                  :disabled="themeXferBusy || !themeImportParsed || themeImportParsed.error !== undefined || themeImportable === 0"
                  @click="confirmThemeImport()"
                >导入 {{ themeImportable }} 套</button>
              </div>
            </div>
          </div>
        </div>

        <h3 style="margin-top: 26px">封面</h3>
        <div class="sh-sub">`#163` 封面配置 —— 对齐上游 `pref_config_cover.xml`；「仅 WiFi 加载」在 Web 上无对应能力，不移植。</div>
        <div class="setting-row">
          <div class="setting-info">
            <b>强制使用默认封面</b>
            <span>上游 `useDefaultCover`：忽略源站封面，全部用下面生成的封面（书名/作者文字 + 底色）</span>
          </div>
          <div class="switch" :class="{ on: reader.prefs.cover.useDefaultCover }" @click="reader.patchCover({ useDefaultCover: !reader.prefs.cover.useDefaultCover })"></div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>封面显示书名 / 作者 —— 日间</b><span>关掉书名时作者一并禁用（照抄上游联动）</span></div>
          <div class="duo">
            <div class="switch" :class="{ on: reader.prefs.cover.coverShowName }" @click="reader.patchCover({ coverShowName: !reader.prefs.cover.coverShowName })"></div>
            <div class="switch" :class="{ on: reader.prefs.cover.coverShowAuthor, off: !reader.prefs.cover.coverShowName }" @click="reader.prefs.cover.coverShowName && reader.patchCover({ coverShowAuthor: !reader.prefs.cover.coverShowAuthor })"></div>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>封面显示书名 / 作者 —— 夜间</b><span>同上，对应 `coverShowNameN` / `coverShowAuthorN`</span></div>
          <div class="duo">
            <div class="switch" :class="{ on: reader.prefs.cover.coverShowNameN }" @click="reader.patchCover({ coverShowNameN: !reader.prefs.cover.coverShowNameN })"></div>
            <div class="switch" :class="{ on: reader.prefs.cover.coverShowAuthorN, off: !reader.prefs.cover.coverShowNameN }" @click="reader.prefs.cover.coverShowNameN && reader.patchCover({ coverShowAuthorN: !reader.prefs.cover.coverShowAuthorN })"></div>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>封面文字横排</b>
            <span>上游 `coverHorizontal`；默认关闭 = 竖排（Android 原生习惯，PC 上可按喜好开）</span>
          </div>
          <div class="switch" :class="{ on: reader.prefs.cover.coverHorizontal }" @click="reader.patchCover({ coverHorizontal: !reader.prefs.cover.coverHorizontal })"></div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>封面保留标点</b><span>上游 `coverKeepPunctuation`；关闭时去掉 Unicode 标点（`bdRegex` = `\p{P}`）</span></div>
          <div class="switch" :class="{ on: reader.prefs.cover.coverKeepPunctuation }" @click="reader.patchCover({ coverKeepPunctuation: !reader.prefs.cover.coverKeepPunctuation })"></div>
        </div>
      </template>

      <!-- 阅读 -->
      <template v-else-if="section === 'reading'">
        <h3>阅读</h3>
        <div class="sh-sub">
          阅读器行为设置。阅读样式（字号 / 排版 / 颜色 / 边距 / 标题 / 下划线 / 简繁转换）的入口已移到阅读界面工具栏的「样式」按钮。
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>续读记忆</b><span>打开书架卡片自动定位到最后阅读章节</span></div>
          <span class="tag green">已启用</span>
        </div>
        <!-- `#144`：阅读时长记录（`AppConfig.enableReadRecord`，默认开） -->
        <div class="setting-row">
          <div class="setting-info">
            <b>记录阅读时长</b>
            <span>
              对应上游 `AppConfig.enableReadRecord`（默认 **开**）。按**书名**累计阅读时间（同上游
              `ReadRecord` 主键），存在服务端并在换设备时聚合；翻章/离开阅读/页面隐藏时结算。
            </span>
          </div>
          <div class="setting-input">
            <label class="rr-global" data-rr-global>
              <input
                type="checkbox" :checked="reader.prefs.enableReadRecord"
                @change="reader.patchPrefs({ enableReadRecord: !reader.prefs.enableReadRecord })"
              />
              {{ reader.prefs.enableReadRecord ? '已启用' : '已关闭' }}
            </label>
          </div>
        </div>
        <!-- 5-5：正文预缓存窗口（用户要求：默认保持 20 章未读正文缓存） -->
        <div class="setting-row">
          <div class="setting-info">
            <b>预缓存章节数</b>
            <span>
              书架里的书随阅读进度**自动向后缓存**这么多「未读章节」的正文，保持窗口大小（默认 20，0 = 关闭）。
              缓存后可离线/断网阅读；掉出窗口的缓存会被清理（<b>不会</b>动你点「⬇ 缓存」手动缓存的那批）。
            </span>
          </div>
          <div class="setting-input">
            <input
              :value="reader.precacheCount" type="number" min="0" max="200"
              @change="reader.setPrecacheCount(Number(($event.target as HTMLInputElement).value))"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>当前预缓存</b>
            <span v-if="reader.precacheState.running">后台缓存中 {{ reader.precacheState.done }} / {{ reader.precacheState.total }}</span>
            <span v-else>窗口 {{ reader.precacheCount }} 章 · 空闲</span>
          </div>
          <button class="btn sm" @click="reader.prefetchWindow()">立即维护窗口</button>
        </div>
      </template>

      <!-- `#144`：净化（替换）规则 -->
      <template v-else-if="section === 'purify'">
        <h3>净化</h3>
        <div class="sh-sub">
          用户**全局**替换规则（对齐 Legado `ReplaceRule`）。规则存在服务端（`/api/user/replace-rules`），
          换设备/换浏览器都能带走；在**阅读时**应用，**缓存里存的仍是原文**。
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>正文默认启用净化</b>
            <span>
              对应上游 `AppConfig.replaceEnableDefault`（默认 **开**）—— 这是**全局默认**。
              每本书还能在**阅读界面 →「更多 → 替换净化」**里单独覆盖它（上游
              `Book.ReadConfig.useReplaceRule`，`null` = 跟随这里）。
            </span>
          </div>
          <div class="setting-input">
            <label class="rr-global" data-rr-global>
              <input
                type="checkbox" :checked="reader.prefs.replaceEnableDefault"
                @change="reader.patchPrefs({ replaceEnableDefault: !reader.prefs.replaceEnableDefault })"
              />
              {{ reader.prefs.replaceEnableDefault ? '已启用' : '已关闭' }}
            </label>
          </div>
        </div>
        <ReplaceRulesPanel />
      </template>

      <!-- 播放 -->
      <template v-else-if="section === 'playback'">
        <h3>播放</h3>
        <div class="sh-sub">影视播放与观影历史</div>
        <div class="setting-row">
          <div class="setting-info"><b>观影历史</b><span>影视详情/选集时自动记录，可在影视页删除单条</span></div>
          <button class="btn sm danger" @click="clearWatch">清空观影历史</button>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>播放内核</b><span>m3u8/mp4 直链（video 标签）；播放页管道待接入 play action</span></div>
          <span class="tag orange">建设中</span>
        </div>
      </template>

      <!-- 服务与网络 -->
      <template v-else-if="section === 'network'">
        <h3>服务与网络</h3>
        <div class="sh-sub">后端服务与请求</div>
        <div class="setting-row">
          <div class="setting-info"><b>服务地址</b><span>桌面端内置服务；浏览器直连时与页面同源</span></div>
          <code class="mono">{{ origin }}</code>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>服务状态</b><span>API 心跳探测</span></div>
          <span class="tag" :class="serverOk ? 'green' : 'red'">{{ serverOk === null ? '检测中…' : serverOk ? '在线' : '离线' }}</span>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>引擎</b><span>已加载引擎及能力</span></div>
          <div style="display: flex; gap: 6px; flex-wrap: wrap">
            <span v-for="e in st.engines" :key="e.kind" class="tag">{{ e.kind }} · {{ e.capabilities.join('/') }}</span>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>Cookie / 登录态</b><span>按源隔离，服务端持久化（data/cookies.json）</span></div>
          <span class="tag">{{ st.sources.length }} 源</span>
        </div>
      </template>

      <!-- 数据备份 -->
      <template v-else-if="section === 'backup'">
        <h3>数据备份</h3>
        <div class="sh-sub">用户数据（书架 / 目录 / 书签 / 划线 / 净化 / 字典 / 分组 / 阅读时长 / 偏好）</div>
        <div class="setting-row">
          <div class="setting-info">
            <b>导出用户数据</b>
            <span>JSON 快照，可换设备恢复；正文不在快照里，勾「含目录」后文件会大一些</span>
          </div>
          <div class="setting-input" style="display: flex; gap: 8px; align-items: center">
            <label class="rr-global"><input type="checkbox" v-model="exportWithChapters" />含目录</label>
            <button class="btn sm" :disabled="busy === 'export'" @click="doExport">
              {{ busy === 'export' ? '导出中…' : '导出' }}
            </button>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>导入用户数据</b>
            <span>{{ importHint }}</span>
          </div>
          <div class="setting-input" style="display: flex; gap: 8px; align-items: center">
            <input ref="fileEl" type="file" accept="application/json,.json" style="display: none" @change="onPickFile" />
            <button class="btn sm" :disabled="busy === 'import'" @click="fileEl?.click()">选择文件…</button>
            <button v-if="pending" class="btn sm primary" :disabled="busy === 'import'" @click="doImport">
              {{ busy === 'import' ? '导入中…' : '确认导入' }}
            </button>
          </div>
        </div>
        <div v-if="pending" class="setting-row">
          <div class="setting-info"><b>待导入内容</b><span>{{ pendingSummary }}</span></div>
          <div class="setting-input">
            <label class="rr-global"><input type="checkbox" v-model="overwrite" />覆盖同名项</label>
          </div>
        </div>
        <div v-if="importResultText" class="setting-row">
          <div class="setting-info"><b>上次导入结果</b><span>{{ importResultText }}</span></div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>源清单导出</b><span>Legado 导入格式 JSON（全部源）</span></div>
          <button class="btn sm" @click="exportCookies">导出</button>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>书架（{{ reader.shelf.length }} 条）</b><span>书籍收藏 + 影视收藏，含续读进度（浏览器本地）</span></div>
          <button class="btn sm danger" @click="clearShelf">清空书架</button>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>WebDAV 同步</b><span>跨设备同步书架与进度</span></div>
          <span class="tag orange">规划中</span>
        </div>
      </template>

      <!-- 关于 -->
      <template v-else>
        <div class="about-box">
          <div class="about-logo">阅</div>
          <h3 style="margin: 0 0 4px">阅读 YueDu</h3>
          <div style="color: var(--muted); font-size: 12px">插件式解析引擎聚合 · Legado 书源 / MacCMS（苹果CMS）影视 / RSS（规划中）</div>
          <div style="color: var(--faint); font-size: 11px; margin-top: 10px">UI 风格基于 OmniFlow 原型 · {{ st.engines.length }} 引擎 · {{ st.sources.length }} 源</div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.settings-layout { display: grid; grid-template-columns: 200px 1fr; gap: 20px; align-items: start; max-width: 980px; }
.settings-nav { padding: 8px; }
.settings-nav-item {
  padding: 10px 14px; border-radius: 8px; cursor: pointer;
  font-size: 13px; color: var(--text-1); transition: all 0.15s;
}
.settings-nav-item:hover { background: var(--bg-3); }
.settings-nav-item.on { background: rgba(108, 124, 255, 0.15); color: #fff; }
.settings-content { padding: 20px 22px; min-height: 480px; scrollbar-gutter: stable; }
.settings-content h3 { font-size: 15px; margin: 0 0 6px; }
.sh-sub { font-size: 11.5px; color: var(--faint); margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
.setting-row {
  display: flex; justify-content: space-between; align-items: center; gap: 20px;
  padding: 13px 0; border-bottom: 1px solid var(--border);
}
.setting-row:last-child { border-bottom: none; }
.setting-info b { font-size: 13px; display: block; }
.setting-info span { font-size: 11px; color: var(--muted); margin-top: 3px; display: block; }
.setting-input input, .setting-input select {
  width: 200px; background: var(--bg-3); border: 1px solid var(--border); border-radius: 8px;
  padding: 7px 12px; color: var(--text); font-size: 12px; outline: none;
}
.setting-input input:focus, .setting-input select:focus { border-color: var(--acc-dim); }

/* ---- `#163` 界面主题 ---- */
.color-row { display: flex; gap: 10px; }
.color-item { display: flex; flex-direction: column; align-items: center; gap: 3px; font-size: 10px; color: var(--muted); }
.color-item input[type="color"] {
  width: 40px; height: 26px; padding: 0; border: 1px solid var(--border); border-radius: 6px;
  background: var(--bg-3); cursor: pointer;
}
.duo { display: flex; gap: 8px; align-items: center; }
/* 上游联动：关掉「显示书名」时「显示作者」禁用（CoverConfigFragment.kt:52-55） */
.duo .switch.off { opacity: 0.35; cursor: not-allowed; }
.mono { font-family: var(--mono); font-size: 12px; color: var(--cy); }
.about-box { text-align: center; padding: 30px 20px; }
.about-logo {
  width: 60px; height: 60px; border-radius: 17px; margin: 0 auto 14px;
  background: linear-gradient(135deg, var(--brand), var(--accent));
  display: flex; align-items: center; justify-content: center;
  font-size: 27px; font-weight: 800; color: #fff;
}
@media (max-width: 900px) {
  .settings-layout { grid-template-columns: 1fr; }
}

/* ── #272 主题导入对话框 ─────────────────────────────── */
/* ★ chip 的「选中态」此前没有样式 ⇒ 点「重复→跳过/覆盖」看起来没反应（用户原话「点击无变化」）。
   全局只有静态展示的 chip 样式；这里是可点的开关 chip，必须有自己的 on 态。 */
.mask { position: fixed; inset: 0; z-index: 1300; background: rgba(0, 0, 0, 0.45); display: flex; align-items: flex-start; justify-content: center; padding: 6vh 16px; overflow: auto; }
.chip { padding: 3px 10px; font-size: 12px; border-radius: 999px; background: var(--bg-3); border: 1px solid var(--border); color: var(--muted); cursor: pointer; }
.chip:hover { color: var(--text-0); }
.chip.on { background: rgba(108, 124, 255, 0.16); border-color: var(--brand, #6366f1); color: var(--text-0); box-shadow: 0 0 0 1px var(--brand, #6366f1) inset; }
.green { color: var(--green, #22c55e); }

/* ── #271 主题下拉（自定义：每项带 ✕；当前/内置不可删） ── */
/* `#284` 主题下拉按钮：名字居左、▾ 贴右（与筛选组件对齐） */
.theme-dd-btn { min-width: 200px; display: flex; align-items: center; gap: 6px; text-align: left; }
.theme-dd-cur { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.theme-dd-caret { font-size: 10px; opacity: 0.75; flex-shrink: 0; }
.theme-dd-list {
  position: absolute; top: calc(100% + 4px); left: 0; min-width: 240px; max-height: 260px; overflow: auto; z-index: 40;
  background: var(--bg-1); border: 1px solid var(--border-strong); border-radius: 8px; box-shadow: var(--shadow); padding: 4px;
}
.theme-dd-item { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 6px; cursor: pointer; font-size: 12.5px; color: var(--text-1); }
.theme-dd-item:hover { background: var(--bg-3); }
.theme-dd-item.on { background: rgba(108, 124, 255, 0.16); color: #fff; }
.theme-dd-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.theme-dd-del { border: none; background: transparent; color: var(--muted); cursor: pointer; font-size: 12px; padding: 2px 5px; border-radius: 4px; }
.theme-dd-del:hover { color: var(--red, #ef4444); background: rgba(239, 68, 68, 0.12); }
.theme-dd-lock { opacity: 0.45; font-size: 11px; cursor: not-allowed; }
</style>

