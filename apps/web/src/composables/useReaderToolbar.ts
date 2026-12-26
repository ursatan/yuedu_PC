import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import type { useReaderStore } from '../stores/reader';
import { getDesktopPrefs, isDesktop, setDesktopPrefs } from '../desktop';
import { toast } from '../toast';
import { loadToolPins, saveToolPins } from '../utils/reader-toolbar';
import type { ReaderToolId } from '../utils/reader-toolbar';

/**
 * 阅读浮层的**工具条 / 顶栏**状态（`#221` 按钮固定 + `#806` `D8` 标题栏悬停显隐），
 * 从 `ReaderOverlay.vue` 原样搬出。
 *
 * 搬出的是「标题栏这条横条自己怎么看」这一件事：
 *  · 哪些按钮**直接显示在标题栏**（`toolPins`）、「更多」菜单的开关（`moreOpen`）、
 *    按钮显示设置面板（`toolSettingsOpen`）；小窗入口是否钉回标题栏（`miniPin`）；
 *  · 桌面歌词浮窗的可发现开关（`lyricsFloatEnabled`，落盘在桌面壳 `lyricsEnabled`）；
 *  · 整条标题栏的悬停显隐（`headAutoHide` / `headHidden` / `headCollapsed` 与 3 秒定时器）。
 *
 * ⚠️ 刻意**没搬**的（仍留在 `ReaderOverlay.vue`）：
 *  · `toggleWebLyricsFloat`（Web 歌词浮条，属小窗/浮窗那一组）—— 由参数注入；
 *  · `applySmallState` / `forceScrollMode` 等**写**这些状态的地方（它们还管小窗版面与分页状态机）；
 *  · `<template>` 里的 `.rd-more` / `.rd-toolset` / `.rd-head-dock` 结构、文案、指令，一字未动。
 *
 * 行为零差异：localStorage 键名（`yuedu.reader.toolbar.pins` / `yuedu.reader.toolbar.autohide` /
 * `yuedu.reader.mini.pin`）、3 秒延迟、四条「不收起」判据的顺序、以及每条 toast 文案都与搬之前逐字相同。
 */
export interface ReaderToolbarDeps {
  r: ReturnType<typeof useReaderStore>;
  /** 页内小窗生效中（两档小窗标题栏常显：它是唯一的退出/切档/关闭入口） */
  inPageSmall: ComputedRef<boolean>;
  /** 小窗阅读入口（`更多` 里的那一项：桌面进 Electron 小窗，Web 开/关浏览器小窗） */
  toggleSmallWindow: (tier?: 'regular' | 'bar') => Promise<void>;
  /** Web 端歌词浮条（非桌面端时 `toggleLyricsFloat` 转发给它） */
  toggleWebLyricsFloat: () => void;
  /** `#490` 加入书架对话框（开着时标题栏不收：否则用户点开对话框整条栏消失） */
  addShelfOpen: Ref<boolean>;
}

export function useReaderToolbar(deps: ReaderToolbarDeps) {
  const { r, inPageSmall, toggleSmallWindow, toggleWebLyricsFloat, addShelfOpen } = deps;

/* ---------------- 顶部工具栏 ---------------- */

/**
 * 顶部工具栏：哪些按钮**直接显示在标题栏**，哪些收进「更多」。
 * ★ 关掉的按钮**不是消失** —— 它在「更多」菜单里照样能点到（用户 2026-10-03 的原话）。
 */
const toolPins = ref<Record<ReaderToolId, boolean>>(loadToolPins());
const moreOpen = ref(false);
const toolSettingsOpen = ref(false);
/* B18：小窗阅读入口默认收进「更多」菜单；想让它在标题栏常显时用这个开关把它钉回来
   （与 `toolPins` 分开：那条是「工具按钮是否常显」，这条是「窗口形态入口是否常显」）。 */
const MINI_PIN_KEY = 'yuedu.reader.mini.pin';
function loadMiniPin(): boolean {
  try { return localStorage.getItem(MINI_PIN_KEY) === '1'; } catch { return false; }
}
const miniPin = ref<boolean>(loadMiniPin());
function toggleMiniPin(): void {
  miniPin.value = !miniPin.value;
  try { localStorage.setItem(MINI_PIN_KEY, miniPin.value ? '1' : '0'); } catch { /* 存不下只影响下次默认 */ }
}
/** 「更多」里的小窗阅读入口：先收菜单再切（桌面进 Electron 小窗，Web 开/关浏览器小窗/页内浮窗） */
function onSmallMenuClick(): void {
  moreOpen.value = false;
  void toggleSmallWindow('regular');
}

/**
 * 桌面歌词浮窗的可发现入口（用户 2026-11-08 反馈：只在设置页深处，阅读时找不到）。
 * · 这里只切 `lyricsEnabled`（与设置页同一个落盘字段），不改朗读状态；
 * · 默认仍是 **关闭**（系统级置顶窗首次出现比「找不到入口」更打扰）；
 * · 打开后只要「朗读中 + 有当前句 + 未锁屏 + 不在小窗」就显示（见 desktop-lib.lyricsShouldShow）；
 *   语义与条形档一致：**浮条的一个功能模式**，由用户主动开关，不再要求主窗失焦。
 */
const lyricsFloatEnabled = ref(false);
async function refreshLyricsFloatPref(): Promise<void> {
  if (!isDesktop()) return;
  try {
    const p = await getDesktopPrefs();
    if (p?.prefs) lyricsFloatEnabled.value = p.prefs.lyricsEnabled === true;
  } catch { /* 旧外壳 / 读取失败：保持关闭态，不打断阅读 */ }
}
async function toggleLyricsFloat(): Promise<void> {
  if (!isDesktop()) { toggleWebLyricsFloat(); return; }
  const next = !lyricsFloatEnabled.value;
  lyricsFloatEnabled.value = next;
  try {
    const res = await setDesktopPrefs({ lyricsEnabled: next });
    if (res && !res.ok) {
      lyricsFloatEnabled.value = !next;
      toast(`保存失败：${res.error || '未知原因'}`, 'warn', 8000);
      return;
    }
    toast(next
      ? '已开启桌面歌词浮窗：朗读中就显示当前句（暂停或进入小窗即隐藏）'
      : '已关闭桌面歌词浮窗', 'info', 8000);
  } catch (e) {
    lyricsFloatEnabled.value = !next;
    toast(`保存失败：${e instanceof Error ? e.message : String(e)}`, 'warn', 8000);
  }
}
function openMoreMenu(): void {
  moreOpen.value = !moreOpen.value;
}
function toggleToolPin(id: ReaderToolId): void {
  toolPins.value = { ...toolPins.value, [id]: !toolPins.value[id] };
  saveToolPins(toolPins.value);
}

/**
 * `#806` `D8` **标题栏悬停显隐**。
 *
 * 口径（用户 2026-11-06 拍板）：鼠标移入顶部热区 → 标题栏显示；移出 3 秒 → 收起。
 * · **只作用于正文阅读态**（`r.chapter` 非空）；详情页标题栏常显，不进这套判据；
 * · 不碰 `headerVisible`（那是页眉，判据完全独立，见上方 `headerVisible` 的注释）；
 * · `toolPins` 只决定「哪些按钮常显在标题栏」，本功能只控制**整条标题栏**的显隐，两者互不影响；
 * · 触屏没有 hover ⇒ 不启用自动隐藏（否则用户点不到按钮），触屏仍常显。
 *
 * ★ 收起只切 `opacity` / `pointer-events`，**不改高度** —— 与页眉 `.rd-tip-off` 同一条纪律：
 *   布局高度恒定就不会出现「收起 → 内容上跳 → 用户滚动 → 是否显示判据翻转」的反馈环。
 */
const HEAD_AUTOHIDE_KEY = 'yuedu.reader.toolbar.autohide';
function loadHeadAutoHide(): boolean {
  try {
    const v = localStorage.getItem(HEAD_AUTOHIDE_KEY);
    return v == null ? true : v === '1';
  } catch {
    return true; // 隐私模式/坏数据：按默认启用，存不下不影响阅读
  }
}
const headAutoHide = ref<boolean>(loadHeadAutoHide());
function saveHeadAutoHide(v: boolean): void {
  try { localStorage.setItem(HEAD_AUTOHIDE_KEY, v ? '1' : '0'); } catch { /* 不打断阅读 */ }
}
const HEAD_HIDE_DELAY = 3000;
const headHidden = ref(false);
/** 鼠标是否停在热区内 —— 3 秒定时到点时若仍停着就不收（避免「手还在上面，栏先消失」） */
const headHovering = ref(false);
let headHideTimer = 0;
function clearHeadHideTimer(): void {
  if (headHideTimer) { window.clearTimeout(headHideTimer); headHideTimer = 0; }
}
/** 立刻露出标题栏（移入热区 / 点热区 / 关闭子浮层都走这里） */
function revealHead(): void {
  clearHeadHideTimer();
  headHidden.value = false;
}
function onHeadZoneEnter(): void {
  headHovering.value = true;
  revealHead();
}
function onHeadZoneLeave(): void {
  headHovering.value = false;
  scheduleHeadHide();
}
/** 移出热区后 3s 收起；「更多」/按钮设置/加入书架还开着时先不收（否则用户点开菜单整条消失） */
function scheduleHeadHide(): void {
  clearHeadHideTimer();
  // B18：两档小窗都禁用悬停隐藏（否则小窗里标题栏一收，用户找不到退出/切档/关闭）
  if (inPageSmall.value) return;
  if (!headAutoHide.value || !r.chapter) return;
  // 触屏没有 hover：收起后用户没有「移入」这个动作，会点不到按钮 ⇒ 不启用
  if (window.matchMedia && !window.matchMedia('(hover: hover)').matches) return;
  headHideTimer = window.setTimeout(() => {
    headHideTimer = 0;
    if (!headAutoHide.value || !r.chapter) return;
    if (inPageSmall.value || headHovering.value) return; // 小窗态 / 手还在顶部：这次定时作废
    if (moreOpen.value || toolSettingsOpen.value || addShelfOpen.value) return;
    headHidden.value = true;
  }, HEAD_HIDE_DELAY);
}
function toggleHeadAutoHide(): void {
  headAutoHide.value = !headAutoHide.value;
  saveHeadAutoHide(headAutoHide.value);
  if (!headAutoHide.value) revealHead();
  else scheduleHeadHide();
}
/** 真正应用「收起」：子浮层开着 / 详情态 / 关闭开关时都不收 */
const headCollapsed = computed(() =>
  !inPageSmall.value // B18：两档小窗标题栏常显（它是唯一的退出/切档/关闭入口）
  && headAutoHide.value
  && !!r.chapter
  && headHidden.value
  && !moreOpen.value
  && !toolSettingsOpen.value
  && !addShelfOpen.value,
);
// 打开正文 / 换章 ⇒ 给用户 3 秒看标题栏；退回详情或关浮层 ⇒ 立刻恢复常显
watch(
  () => [r.open, r.chapter] as const,
  ([open, ch]) => {
    if (open && ch) scheduleHeadHide();
    else revealHead();
  },
);
onBeforeUnmount(clearHeadHideTimer);

  return {
    toolPins,
    moreOpen,
    toolSettingsOpen,
    MINI_PIN_KEY,
    loadMiniPin,
    miniPin,
    toggleMiniPin,
    onSmallMenuClick,
    lyricsFloatEnabled,
    refreshLyricsFloatPref,
    toggleLyricsFloat,
    openMoreMenu,
    toggleToolPin,
    HEAD_AUTOHIDE_KEY,
    loadHeadAutoHide,
    headAutoHide,
    saveHeadAutoHide,
    HEAD_HIDE_DELAY,
    headHidden,
    headHovering,
    clearHeadHideTimer,
    revealHead,
    onHeadZoneEnter,
    onHeadZoneLeave,
    scheduleHeadHide,
    toggleHeadAutoHide,
    headCollapsed,
  };
}
