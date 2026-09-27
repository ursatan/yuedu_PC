import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { runAction, aggregateSearch } from '../api';
// 离线缓存（IndexedDB）：章节正文的读写，见 utils/chapter-cache.ts 的语义说明
import { getCachedChapter, putCachedChapter, countCached, clearCached } from '../utils/chapter-cache';
import {
  DEFAULT_BOOK_SORT, addGroupBit, isInGroup, isUngrouped, nextGroupId, removeGroupBit,
  uniqueGroupName, type ShelfGroup,
} from '../shelf-groups';
export type { ShelfGroup };

/**
 * 书签（用户 4-4）。字段**照 Legado `Bookmark.kt` 逐条对齐**：
 * `time`(主键) / `bookName` / `bookAuthor` / `chapterIndex` / `chapterPos` /
 * `chapterName` / `bookText`(章节名快照) / `content`(选中文本)。
 * 本仓另加 `sourceId` —— Legado 用「书名+作者」定位书，同名书会串；加源 id 更稳。
 */
export interface Bookmark {
  time: number;
  sourceId: string;
  bookName: string;
  bookAuthor: string;
  chapterIndex: number;
  chapterPos: number;
  chapterName: string;
  bookText: string;
  content: string;
}

/** 书架条目（localStorage 持久化）。kind: book(默认)/video——影视收藏走 video */
export interface ShelfBook {  /**
   * 唯一键（`itemKey(sourceId, payload)`）。
   *
   * ⚠️ 早期版本**用书名当键**，导致两个真 bug（2026-09-16 修）：
   *  ① 同名书（不同源 / 同源不同版本）互相覆盖书架与续读进度；
   *  ② 续读定位靠"索引用"，跨书复用 → 「打开 B 书，目录却定位到 A 书读过的第 3 章」。
   * Legado 用 `bookUrl` 作 `Book` 表主键，这里是它的等价物。
   */
  key?: string;
  sourceId: string; payload: unknown; title: string; author?: string; cover?: string; kind?: string;
  lastChapter?: { title: string; payload: unknown }; lastIdx?: number; updatedAt?: number;
  /**
   * 播放进度（秒）。**对齐 OmniFlow** 的 `progressSec`/`durationSec`（影视库进度条用）。
   * 仅视频类会写；由 `PlayerOverlay` 节流上报（见 `recordProgress`）。
   */
  progressSec?: number;
  durationSec?: number;
  /**
   * **分组位掩码**（契约 `ShelfBook.group`，见 `shelf-groups.ts` 顶部注释）。
   * 一本书可同时属于多个分组；`0` = 未分组。
   */
  group?: number;
  /**
   * 「更新时间」排序用 —— ⚠️ **本仓是近似口径**：取**最近一次成功加载这本书目录的时间**。
   *
   * 为什么不能照 Legado 取真值：Legado 的 `latestChapterTime` 来自目录刷新时对章节
   * `updateTime` 的解析，而我们的引擎把 `ruleToc.updateTime` 输出成**字符串** `chapter.tag`
   * （`packages/core/src/contract/types.ts:228` 注释：更新时间/字数等），**没有时间戳**。
   * 与其编一个数字，不如如实记录「我们最后一次确认它的目录是什么时候」，UI 提示里写清。
   */
  latestChapterTime?: number;
  /** 目录章节总数（加载目录时记录）—— 对应 Legado `Book.totalChapterNum`；给「按进度」排序算百分比 */
  totalChapterNum?: number;
}

/** 观影历史（影视详情/播放时记录） */
export interface WatchEntry {
  key?: string;
  sourceId: string; payload: unknown; title: string; cover?: string;
  lastEpisode?: { title: string; payload: unknown };
  updatedAt?: number;
  /** 播放进度（秒）—— 影视库「继续观看」的进度条 / 续播定位用 */
  progressSec?: number;
  durationSec?: number;
}
const WATCH_KEY = 'yuedu-watch-history';

/**
 * 书/剧的唯一标识 = 源 + 内容标识。
 *
 * 优先级：legado 书 `bookUrl` → maccms 影视 `vodId` → 通用 `url` → 兜底「键排序后的稳定 JSON」。
 * 为什么不能只用标题：同名不同源是两本书（Legado 亦如此），用书名会把它们并成一条。
 */
export function itemKey(sourceId: string, payload: unknown): string {
  const p = (payload ?? {}) as Record<string, unknown>;
  let id: string;
  if (typeof p.bookUrl === 'string' && p.bookUrl) id = p.bookUrl;
  else if (p.vodId != null && p.vodId !== '') id = `vod:${String(p.vodId)}`;
  else if (typeof p.url === 'string' && p.url) id = p.url;
  else {
    try {
      id = JSON.stringify(p, Object.keys(p).sort());
    } catch {
      id = String(p);
    }
  }
  return `${sourceId}\u0000${id}`;
}

/** 阅读链全局状态：详情 → 目录 → 正文（+ 换源 / 书架续读）。
 *  做成 pinia store + 全局浮层（MainLayout 挂 ReaderOverlay），
 *  任何视图的卡片都能一键打开，跨路由切换不丢状态。 */
export const useReaderStore = defineStore('reader', () => {
  const open = ref(false);
  const sourceId = ref('');
  /**
   * 详情数据（**引擎契约字段为准**）。
   *
   * ⚠️ 字段名必须与 `@yuedu/core` 的 `UnifiedDetail` 一致：作者 = `subtitle`、简介 = `summary`
   * （引擎 `engine.ts` 的 detail 组装：`subtitle: author 规则`、`summary: intro 规则`）。
   * 这里曾声明/渲染成 `author` / `intro` —— 引擎从不返回这两个名字，且**没有映射层**，
   * 结果书籍详情页的**作者与简介永远不显示**（只剩书名/封面/标签/meta，与影视详情页行为不一致）。
   * `author` / `intro` 仅作**兼容别名**保留（`normalizeDetail` 会把契约字段填进来）。
   */
  const detail = ref<{
    id?: string;
    title?: string;
    /** 引擎契约：作者 */
    subtitle?: string;
    /** 引擎契约：简介 */
    summary?: string;
    /** 兼容别名（= subtitle / summary，由 normalizeDetail 填） */
    author?: string;
    intro?: string;
    cover?: string;
    kind?: string;
    coverDecode?: boolean;
    chapters?: Array<{
      title: string; payload: unknown;
      isVolume?: boolean; isVip?: boolean; isPay?: boolean; tag?: string;
    }>;
    meta?: Record<string, string>; tags?: string[];
  } | null>(null);
  const detailLoading = ref(false);
  const detailErr = ref('');
  const chapter = ref<{ title?: string; paragraphs?: string[]; subContent?: string; imageStyle?: string; imageDecode?: boolean; media?: { url: string; headers?: Record<string, string> } } | null>(null);
  const contentLoading = ref(false);
  /**
   * 当前阅读到的章节下标（-1 = 未进入任何章节）。
   *
   * ⚠️ 必须随「换书」清零：`ReaderOverlay` 的目录用 `chapterIdx === i` 标记当前章，
   * 不清则打开另一本书时目录仍高亮上一本的章节（实测症状「目录定位到第 3 章」，跨多个源）。
   */
  const chapterIdx = ref(-1);
  const readerFont = ref(Number(localStorage.getItem('yuedu-reader-font') ?? 15));
  const readerTheme = ref<'dark' | 'sepia'>((localStorage.getItem('yuedu-reader-theme') as 'dark' | 'sepia') ?? 'dark');
  const it0 = ref<Record<string, unknown> | null>(null);

  // 换源
  const switching = ref(false);
  const switchResults = ref<Array<{ sourceId: string; title: string; payload: unknown }>>([]);
  const switchOpen = ref(false);

  // 书架（localStorage 持久化）
  const SHELF_KEY = 'yuedu-bookshelf';
  const shelf = ref<ShelfBook[]>(JSON.parse(localStorage.getItem(SHELF_KEY) ?? '[]'));

  function saveShelf() {
    localStorage.setItem(SHELF_KEY, JSON.stringify(shelf.value));
  }

  /**
   * 书签（用户 4-4；字段照 Legado `Bookmark.kt` 逐条对齐）。
   *
   * Legado 的字段与我们的落点：
   *   · `time`（主键，毫秒）→ 我们同样用它当主键（同一毫秒重复由 `at` 兜底去重）;
   *   · `bookName` / `bookAuthor` / `chapterIndex` / `chapterPos` / `chapterName` /
   *     `bookText`（章节名快照）/ `content`（选中文本）→ **原样保留**；
   *   · 额外加 `sourceId`：Legado 用「书名+作者」定位书（同名书会串），我们加源 id 更稳。
   *
   * `chapterPos` 是**选中文本在本章正文里的字符偏移**（Legado 用它把书签跳回原位置），
   * 我们按「本章拼接后的纯文本」算，跳转时用它滚动定位。
   */
  const BOOKMARK_KEY = 'yuedu-bookmarks';
  const bookmarks = ref<Bookmark[]>(JSON.parse(localStorage.getItem(BOOKMARK_KEY) ?? '[]'));
  function saveBookmarks() {
    localStorage.setItem(BOOKMARK_KEY, JSON.stringify(bookmarks.value));
  }
  /** 当前这本书的书签（按 time 倒序：最新的在前） */
  const currentBookmarks = computed(() =>
    bookmarks.value.filter((b) => b.sourceId === sourceId.value && b.bookName === (detail.value?.title ?? '')).sort((a, b) => b.time - a.time),
  );
  function addBookmark(p: { chapterIndex: number; chapterPos: number; chapterName: string; content: string }): Bookmark {
    const b: Bookmark = {
      time: Date.now(),
      sourceId: sourceId.value,
      bookName: detail.value?.title ?? '',
      bookAuthor: detail.value?.author ?? detail.value?.subtitle ?? '',
      chapterIndex: p.chapterIndex,
      chapterPos: p.chapterPos,
      chapterName: p.chapterName,
      bookText: p.chapterName,
      content: p.content,
    };
    bookmarks.value = [b, ...bookmarks.value].slice(0, 500);
    saveBookmarks();
    return b;
  }
  function removeBookmark(time: number): void {
    bookmarks.value = bookmarks.value.filter((b) => b.time !== time);
    saveBookmarks();
  }
  function hasBookmarkAt(chapterIndex: number, pos: number): boolean {
    return currentBookmarks.value.some((b) => b.chapterIndex === chapterIndex && Math.abs(b.chapterPos - pos) < 2);
  }

  /** 当前正在看的书/剧的键（详情页上下文由 sourceId + it0.payload 决定） */
  const currentKey = computed(() => itemKey(sourceId.value, it0.value?.payload));
  function hasInShelf(key: string): boolean {
    return !!key && shelf.value.some((b) => b.key === key);
  }
  const inCurrentShelf = computed(() => hasInShelf(currentKey.value));

  function toggleShelf() {
    const d = detail.value;
    if (!d?.title) return;
    const key = currentKey.value;
    if (hasInShelf(key)) {
      shelf.value = shelf.value.filter((b) => b.key !== key);
    } else {
      shelf.value.unshift({
        key,
        sourceId: sourceId.value,
        payload: (it0.value ?? {}).payload ?? {},
        title: d.title,
        author: d.author,
        cover: d.cover,
        kind: (it0.value?.kind as string) ?? 'book',
        // `updatedAt` ≈ Legado `durChapterTime`，其默认值就是「当前时间」（`Book.kt:87`）——
        // 排序（最近阅读）与影视库都靠它，新加入的书不该是 0
        updatedAt: Date.now(),
      });
    }
    saveShelf();
  }
  function removeFromShelf(b: ShelfBook) {
    shelf.value = shelf.value.filter((x) => x !== b);
    saveShelf();
  }

  /**
   * **加入书架并可指定分组**（「加入书架」对话框的落地动作；用户实测 ①-3）。
   * 已在书架时只更新分组（同一个入口也能当「改分组」用）。
   */
  function addToShelf(groupId?: number): void {
    const d = detail.value;
    if (!d?.title) return;
    const key = currentKey.value;
    let b = shelf.value.find((x) => x.key === key);
    if (!b) {
      b = {
        key,
        sourceId: sourceId.value,
        payload: (it0.value ?? {}).payload ?? {},
        title: d.title,
        author: d.author,
        cover: d.cover,
        kind: (it0.value?.kind as string) ?? 'book',
        updatedAt: Date.now(),
      };
      shelf.value.unshift(b);
    }
    if (groupId !== undefined) setBookGroup(b, groupId);
    saveShelf();
  }

  /* ------------------------------------------------------------------ *
   * 书架分组（模型与语义见 `apps/web/src/shelf-groups.ts` 顶部）
   * ------------------------------------------------------------------ */

  const GROUPS_KEY = 'yuedu-shelf-groups';
  /**
   * 全局书架排序（对应 Legado `AppConfig.bookshelfSort`）：分组 `bookSort < 0`（跟随全局）时用它。
   * 「全部 / 未分组」这两个虚拟视图没有自己的组，也走这个值。
   */
  const SHELF_SORT_KEY = 'yuedu-bookshelf-sort';
  const shelfSort = ref<number>(Number(localStorage.getItem(SHELF_SORT_KEY) ?? String(DEFAULT_BOOK_SORT)));
  function setShelfSort(v: number): void {
    shelfSort.value = v;
    localStorage.setItem(SHELF_SORT_KEY, String(v));
  }
  const groups = ref<ShelfGroup[]>(JSON.parse(localStorage.getItem(GROUPS_KEY) ?? '[]'));
  function saveGroups() {
    localStorage.setItem(GROUPS_KEY, JSON.stringify(groups.value));
  }
  /** 按 `order` 排好的分组（管理页与左栏共用，保证两处顺序一致） */
  const groupsSorted = computed(() =>
    groups.value.slice().sort((a, b) => a.order - b.order || a.groupId - b.groupId),
  );
  /** 左栏只显示 `show` 的分组（Legado `BookGroup.show` + `BookGroupDao.flowShow`） */
  const groupsVisible = computed(() => groupsSorted.value.filter((g) => g.show));

  /**
   * 书架页**实际展示**的书（不含影视收藏）。
   *
   * 影视有自己的页面（`views/VideoLibView.vue`），但收藏条目和书共用 `shelf` 数组
   * （`toggleShelf` 只按 `kind` 区分）。分组计数**必须用同一个池子**，否则会出现
   * 「全部分组 2 本、未分组 3 本」这种自相矛盾的数字（实测过）。
   */
  const shelfPool = computed(() => shelf.value.filter((b) => b.kind !== 'video'));
  function groupBookCount(groupId: number): number {
    return shelfPool.value.filter((b) => isInGroup(b.group, groupId)).length;
  }
  const ungroupedCount = computed(
    () => shelfPool.value.filter((b) => isUngrouped(b.group, groups.value)).length,
  );

  /** 新建分组（照 Legado `GroupViewModel.addGroup`：`order = maxOrder + 1` ⇒ 排在最后） */
  function createGroup(name: string, bookSort = -1, show = true): ShelfGroup | null {
    const gid = nextGroupId(groups.value);
    if (!gid) return null; // 已达上限（见 shelf-groups.ts 的 SHELF_GROUP_MAX）
    const g: ShelfGroup = {
      groupId: gid,
      groupName: uniqueGroupName(name, groups.value),
      order: groups.value.reduce((m, x) => Math.max(m, x.order), 0) + 1,
      show,
      bookSort,
    };
    groups.value = [...groups.value, g];
    saveGroups();
    return g;
  }

  function updateGroup(groupId: number, patch: Partial<Omit<ShelfGroup, 'groupId'>>): void {
    const g = groups.value.find((x) => x.groupId === groupId);
    if (!g) return;
    const next: Partial<ShelfGroup> = { ...patch };
    if (patch.groupName !== undefined) next.groupName = patch.groupName.trim() || g.groupName;
    Object.assign(g, next);
    saveGroups();
  }

  /**
   * 删除分组。**两步都要做**（照 Legado `GroupViewModel.delGroup`）：
   * ① 从每本书上清掉这一位；② 删组。
   * 只删组不清位 ⇒ 书上留着指向不存在分组的位 ⇒ 该书在「未分组」里查不到、
   * 又不在任何分组里，变成**看不见的书**（Legado 的 `flowNetNoGroup` 判据正是为这种情况兜底）。
   */
  function deleteGroup(groupId: number): void {
    for (const b of shelf.value) b.group = removeGroupBit(b.group ?? 0, groupId);
    groups.value = groups.value.filter((g) => g.groupId !== groupId);
    saveShelf();
    saveGroups();
  }

  /** 分组排序：与相邻分组交换位置，并把 order 重写成紧凑的 1..N（持久化/迁移都干净） */
  function moveGroup(groupId: number, delta: number): void {
    const list = groupsSorted.value.slice();
    const i = list.findIndex((g) => g.groupId === groupId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    const moved = list.splice(i, 1)[0];
    if (!moved) return;
    list.splice(j, 0, moved);
    // 注意：`list` 里的对象就是 `groups` 里的对象（slice 只复制数组），改 order 直接生效
    list.forEach((g, idx) => {
      g.order = idx + 1;
    });
    saveGroups();
  }

  /**
   * 设置书的分组（**下拉单选语义**：先清掉所有用户分组位，再置目标位；`groupId <= 0` = 未分组）。
   *
   * ⚠️ Legado 原始的「加入书架」对话框是**多选**（直接改位掩码，一本书可同时在多个组）；
   * 用户实测 ①-3 要求「现有分组**下拉列表**选择」⇒ 这里是单选语义。
   * 字段仍是位掩码（见 `shelf-groups.ts`），将来要做多选不用改数据。
   */
  function setBookGroup(b: ShelfBook, groupId: number): void {
    let mask = b.group ?? 0;
    for (const g of groups.value) mask = removeGroupBit(mask, g.groupId);
    if (groupId > 0) mask = addGroupBit(mask, groupId);
    b.group = mask;
    saveShelf();
  }

  /** 0~100 进度：「按进度」排序用。视频按 播放秒/总秒；书籍按 (读到第几章+1)/章节总数 */
  function progressPercentOf(b: ShelfBook): number {
    if (b.durationSec && b.durationSec > 0 && b.progressSec) {
      return Math.min(100, Math.round((100 * b.progressSec) / b.durationSec));
    }
    if (b.totalChapterNum && b.totalChapterNum > 0 && b.lastIdx !== undefined && b.lastIdx >= 0) {
      return Math.min(100, Math.round((100 * (b.lastIdx + 1)) / b.totalChapterNum));
    }
    return 0;
  }

  /**
   * 目录加载成功 → 记「更新时间」与章节总数（只对**已在书架**的书生效）。
   *
   * 口径与 Legado 一致（不是编的）：`BookChapterList.kt:173` 在（重新）加载目录后
   * `book.latestChapterTime = System.currentTimeMillis()`；章节数对应 `Book.totalChapterNum`。
   */
  function noteTocLoaded(chapterCount: number): void {
    if (!(chapterCount > 0)) return;
    const b = shelf.value.find((x) => x.key === currentKey.value);
    if (!b) return;
    b.latestChapterTime = Date.now();
    b.totalChapterNum = chapterCount;
    saveShelf();
  }

  function saveProgress(ch: { title: string; payload: unknown }) {
    const b = shelf.value.find((x) => x.key === currentKey.value);
    if (!b) return;
    b.lastChapter = { title: ch.title, payload: ch.payload };
    b.lastIdx = chapterIdx.value;
    b.updatedAt = Date.now();
    saveShelf();
    if (b.kind === 'video') recordWatch(b.sourceId, b.payload, b.title, b.cover, ch);
  }

  // ---- 观影历史 ----
  const watchHistory = ref<WatchEntry[]>(JSON.parse(localStorage.getItem(WATCH_KEY) ?? '[]'));
  function saveWatch() {
    localStorage.setItem(WATCH_KEY, JSON.stringify(watchHistory.value));
  }
  /** 影视：详情打开即记录；播放章节时更新进度 */
  function recordWatch(sid: string, payload: unknown, title: string, cover?: string, ep?: { title: string; payload: unknown }) {
    const key = itemKey(sid, payload);
    let e = watchHistory.value.find((x) => x.key === key);
    if (!e) {
      e = { key, sourceId: sid, payload, title, cover };
      watchHistory.value.unshift(e);
    }
    e.updatedAt = Date.now();
    if (ep) e.lastEpisode = { title: ep.title, payload: ep.payload };
    if (cover) e.cover = cover;
    saveWatch();
  }
  function removeWatch(e: WatchEntry) {
    watchHistory.value = watchHistory.value.filter((x) => x !== e);
    saveWatch();
  }
  /** 清空观影历史（**保留影视收藏** —— 收藏在 shelf 里，见影视库「清空历史」按钮） */
  function clearHistory() {
    watchHistory.value = [];
    saveWatch();
  }
  /**
   * 记录播放进度（秒）。对齐 OmniFlow：`progressSec` / `durationSec` 写入观影历史，
   * 影视库据此画进度条、「继续观看」据此续播。
   *
   * ⚠️ 由播放器**节流**后调用（见 `PlayerOverlay`）：`timeupdate` 每秒触发 4 次，
   * 每次都写 localStorage 会明显卡顿。
   * 同时更新架上的影视条目（收藏卡片也要进度条）。
   */
  function recordProgress(sid: string, payload: unknown, sec: number, dur: number) {
    if (!Number.isFinite(sec) || !Number.isFinite(dur) || dur <= 0) return;
    const key = itemKey(sid, payload);
    const w = watchHistory.value.find((x) => x.key === key);
    if (w) {
      w.progressSec = sec;
      w.durationSec = dur;
      w.updatedAt = Date.now();
      saveWatch();
    }
    const b = shelf.value.find((x) => x.key === key);
    if (b) {
      b.progressSec = sec;
      b.durationSec = dur;
      saveShelf();
    }
  }

  // ---- 老数据迁移：早期条目没有 key（当时按书名识别）→ 按新规则补算 ----
  {
    let changed = false;
    for (const b of shelf.value) {
      if (!b.key) {
        b.key = itemKey(b.sourceId ?? '', b.payload);
        changed = true;
      }
    }
    if (changed) saveShelf();
    let wChanged = false;
    for (const w of watchHistory.value) {
      if (!w.key) {
        w.key = itemKey(w.sourceId ?? '', w.payload);
        wChanged = true;
      }
    }
    if (wChanged) saveWatch();
  }

  const watchSorted = computed(() => watchHistory.value.slice().sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)));
  const shelfSorted = computed(() => shelf.value.slice().sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)));
  const bookShelf = computed(() => shelfSorted.value.filter((b) => b.kind !== 'video'));
  const videoShelf = computed(() => shelfSorted.value.filter((b) => b.kind === 'video'));

  type ReaderDetail = NonNullable<typeof detail.value>;

  /** 引擎详情响应 → UI 形态：把契约字段（`subtitle`/`summary`）补成历史别名（`author`/`intro`），
   *  模板里两套名字都能用，避免「字段名不匹配 → 静默不显示」。 */
  function normalizeDetail(d: ReaderDetail): ReaderDetail {
    return {
      ...d,
      author: d.author ?? d.subtitle,
      intro: d.intro ?? d.summary,
    };
  }

  /**
   * 同一本书的详情**再加载**：只补缺失，不清空已有。
   *
   * 为什么需要：详情区（封面/标签/简介/meta）与目录来自同一次 detail 响应，某些源/某些时刻
   * 响应字段偏少（只剩书名），直接 `detail.value = r` 会让上方详情区「只剩书名」——
   * 用户实测的「目录加载成功后详情信息消失」正是这个形态。这里按 `id` 判断同一本书：
   *   · 换书（id 不同）→ 直接用新对象（绝不串书）；
   *   · 同书 → 新值优先，缺失项回落到旧值。
   */
  function mergeDetail(prev: ReaderDetail | null, next: ReaderDetail): ReaderDetail {
    const n = normalizeDetail(next);
    if (!prev?.id || !n.id || prev.id !== n.id) return n;
    const out: ReaderDetail = { ...n };
    for (const k of ['subtitle', 'author', 'summary', 'intro', 'cover'] as const) {
      if (!out[k] && prev[k]) out[k] = prev[k];
    }
    if (!out.tags?.length && prev.tags?.length) out.tags = prev.tags;
    if (!(out.meta && Object.keys(out.meta).length) && prev.meta) out.meta = prev.meta;
    if (!out.chapters?.length && prev.chapters?.length) out.chapters = prev.chapters;
    return out;
  }

  async function loadDetail(it: Record<string, unknown>) {
    detailLoading.value = true;
    try {
      const r = (await runAction(sourceId.value, 'detail', { id: JSON.stringify(it.payload ?? {}) })) as ReaderDetail;
      detail.value = mergeDetail(detail.value, r);
      // 目录到位 → 记「更新时间」与章节总数（只对已在书架的书生效，见 noteTocLoaded）
      noteTocLoaded(detail.value?.chapters?.length ?? 0);
      // 影视：详情打开即记入观影历史
      if (it.kind === 'video') {
        recordWatch(sourceId.value, it.payload ?? {}, r.title ?? String(it.title ?? ''), r.cover ?? (it.cover ? String(it.cover) : undefined));
      }
    } catch (e) {
      detailErr.value = '详情加载失败：' + String(e instanceof Error ? e.message : e);
    } finally {
      detailLoading.value = false;
    }
  }

  /**
   * 打开一章。
   *
   * `opts.cache`（默认 `'read'`）：
   *   · `'read'`  → 先查**离线缓存**，命中直接用（断网/离线也能读）；未命中才请求并**不写**缓存；
   *   · `'refresh'` → **绕过缓存**（用户点「↻ 刷新正文」就是想要最新的）；
   *   · `'write'`  → 请求后**写入缓存**（后台批量缓存用，见 `cacheChapters`）。
   * 只有显式点「离线缓存」才会写盘 —— 不在阅读时偷偷攒缓存（对源站不礼貌、也占用户磁盘）。
   */
  async function openChapter(ch: { title: string; payload: unknown }, opts: { cache?: 'read' | 'refresh' | 'write' } = {}) {
    const chs = detail.value?.chapters ?? [];
    chapterIdx.value = chs.findIndex((c) => c.payload === ch.payload || JSON.stringify(c.payload) === JSON.stringify(ch.payload));
    const mode = opts.cache ?? 'read';
    if (mode === 'read') {
      const hit = await getCachedChapter(sourceId.value, ch.payload);
      if (hit) {
        chapter.value = {
          title: hit.title ?? ch.title, paragraphs: hit.paragraphs ?? [], subContent: hit.subContent,
          imageStyle: hit.imageStyle, imageDecode: hit.imageDecode, media: hit.media,
        };
        detailErr.value = !hit.paragraphs?.length && !hit.media?.url ? '正文为空' : '';
        contentLoading.value = false;
        saveProgress(ch);
        return;
      }
    }
    contentLoading.value = true;
    detailErr.value = '';
    try {
      const r = (await runAction(sourceId.value, 'content', { id: JSON.stringify(ch.payload ?? {}) })) as {
        title?: string; paragraphs?: string[]; subContent?: string; imageStyle?: string; imageDecode?: boolean;
        media?: { url: string; format?: string; alternatives?: string[]; headers?: Record<string, string> };
      };
      // 引擎的 ContentRule.title 会修正章节名（有些站点标题只能在正文页取到）
      chapter.value = { title: r.title ?? ch.title, paragraphs: r.paragraphs ?? [], subContent: r.subContent, imageStyle: r.imageStyle, imageDecode: r.imageDecode, media: r.media };
      /**
       * 「正文为空」只在**真的什么都没有**时报。
       *
       * ⚠️ 媒体类章节（视频/m3u8/文件）`paragraphs` **本来就是空的** —— 内容在 `media` 里。
       * 旧判断只看 paragraphs ⇒ 播放器上方永远挂一条「正文为空」，
       * 看着像出错（用户实测 🎬🔞麻豆传媒AI 打开后就是这个观感）。
       */
      if (!r.paragraphs?.length && !r.media?.url) {
        detailErr.value = '正文为空';
      } else {
        detailErr.value = '';
        saveProgress(ch);
      }
      if (mode === 'write') {
        await putCachedChapter(sourceId.value, ch.payload, {
          ...(r.title ? { title: r.title } : {}),
          paragraphs: r.paragraphs ?? [],
          ...(r.subContent ? { subContent: r.subContent } : {}),
          ...(r.imageStyle ? { imageStyle: r.imageStyle } : {}),
          ...(r.imageDecode !== undefined ? { imageDecode: r.imageDecode } : {}),
          ...(r.media ? { media: r.media } : {}),
        });
      }
    } catch (e) {
      detailErr.value = '正文加载失败：' + String(e instanceof Error ? e.message : e);
    } finally {
      contentLoading.value = false;
    }
  }

  /**
   * **后台批量缓存**（用户 4-3 的「离线缓存」）。
   *
   * 语义：把 `[from, to]` 章**逐章真实请求一遍**并写进 IndexedDB。
   *  · 只跳过卷标题行（没有正文页）；已缓存过的**也重抓一次**（用户点缓存通常就是要最新）；
   *  · **小并发 3**：既比串行快，又不至于把源站打成爬虫（这里没有走网络护栏 ——
   *    那是引擎侧 `/api/run` 的槽位，请求本身就是逐条的）；
   *  · 逐章回报进度（`done/total/failed`），UI 用它显示「缓存中 x/y」；
   *  · 可取消（`cancelCache()`），关闭浮层不自动停 —— 但用户可以手动停。
   */
  const cacheJob = ref<{ running: boolean; from: number; to: number; done: number; total: number; failed: number; err: string }>(
    { running: false, from: 0, to: 0, done: 0, total: 0, failed: 0, err: '' },
  );
  let cacheSeq = 0;
  async function cacheChapters(from: number, to: number): Promise<void> {
    const chs = detail.value?.chapters ?? [];
    if (!chs.length) return;
    const lo = Math.max(0, Math.min(from, to));
    const hi = Math.min(chs.length - 1, Math.max(from, to));
    const targets = chs.slice(lo, hi + 1).map((ch, k) => ({ ch, idx: lo + k })).filter((x) => !x.ch.isVolume);
    const my = ++cacheSeq;
    cacheJob.value = { running: true, from: lo + 1, to: hi + 1, done: 0, total: targets.length, failed: 0, err: '' };
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        if (my !== cacheSeq) return; // 被取消 / 被新任务取代
        const i = next++;
        const t = targets[i];
        if (!t) return;
        try {
          await openChapter(t.ch, { cache: 'write' });
          if (my === cacheSeq) cacheJob.value.done += 1;
        } catch {
          if (my === cacheSeq) cacheJob.value.failed += 1;
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
    } finally {
      if (my === cacheSeq) cacheJob.value.running = false;
    }
  }
  function cancelCache(): void {
    cacheSeq += 1;
    cacheJob.value.running = false;
  }

  /** 上下章：跳过卷标题行（卷没有正文页，对齐 Legado 阅读器行为） */
  function chOffset(delta: number) {
    const chs = detail.value?.chapters ?? [];
    let next = chapterIdx.value + delta;
    while (next >= 0 && next < chs.length && chs[next]?.isVolume) next += delta > 0 ? 1 : -1;
    if (next < 0 || next >= chs.length) return;
    void openChapter(chs[next]!);
  }

  /** 第一个非卷章节（自动开始阅读用） */
  function firstReadableIndex(): number {
    const chs = detail.value?.chapters ?? [];
    return chs.findIndex((c) => !c.isVolume);
  }

  /**
   * 切换「当前书/剧」时的状态清理。**必须清 `chapterIdx`** ——
   * 否则目录高亮会沿用上一本的章节下标（跨书串位，见 chapterIdx 注释）。
   */
  function reset() {
    chapter.value = null;
    detailErr.value = '';
    chapterIdx.value = -1;
  }
  function close() {
    open.value = false;
    chapter.value = null;
    detail.value = null;
    switchOpen.value = false;
    chapterIdx.value = -1;
  }

  /** 打开详情（搜索/发现卡片「详情」按钮） */
  function openDetail(src: string, it: Record<string, unknown>) {
    if (!src || !it.payload) return;
    open.value = true;
    sourceId.value = src;
    it0.value = it;
    reset();
    detail.value = { title: it.title ? String(it.title) : undefined, cover: it.cover ? String(it.cover) : undefined };
    void loadDetail(it);
  }

  /** 直接进阅读：打开详情后自动读第一章（卡片「阅读」按钮） */
  async function readFirst(src: string, it: Record<string, unknown>) {
    openDetail(src, it);
    // 等 detail 拉完再开第一章
    while (detailLoading.value) {
      await new Promise((r) => setTimeout(r, 120));
    }
    const chs = detail.value?.chapters ?? [];
    const i0 = firstReadableIndex();
    const ch0 = i0 >= 0 ? chs[i0] : undefined;
    if (ch0) void openChapter(ch0);
  }

  /** 发现页卡片（源固定） */
  function openFromDiscover(it: Record<string, unknown>) {
    openDetail(sourceId.value, it);
  }

  /** 书架续读：打开详情 → 有进度则直接到最后阅读章节，否则停详情页 */
  async function openShelfBook(b: ShelfBook) {
    open.value = true;
    sourceId.value = b.sourceId;
    it0.value = { payload: b.payload };
    reset();
    detail.value = { title: b.title, author: b.author, cover: b.cover };
    detailLoading.value = true;
    try {
      const r = (await runAction(b.sourceId, 'detail', { id: JSON.stringify(b.payload ?? {}) })) as ReaderDetail;
      if (r) detail.value = mergeDetail(detail.value, r);
      noteTocLoaded(detail.value?.chapters?.length ?? 0);
      const chs = detail.value?.chapters ?? [];
      if (b.lastChapter && chs.length) {
        // 优先按**章节 URL** 定位（标题会变、索引会因目录更新而漂移，URL 最稳）
        const want = (b.lastChapter.payload ?? {}) as { chapterUrl?: string };
        let idx = want.chapterUrl ? chs.findIndex((c) => (c.payload as { chapterUrl?: string } | undefined)?.chapterUrl === want.chapterUrl) : -1;
        if (idx < 0) idx = chs.findIndex((c) => JSON.stringify(c.payload) === JSON.stringify(b.lastChapter!.payload));
        if (idx < 0 && b.lastIdx !== undefined && b.lastIdx < chs.length) idx = b.lastIdx;
        if (idx >= 0) void openChapter(chs[idx]!);
      }
    } catch (e) {
      detailErr.value = '详情加载失败：' + String(e instanceof Error ? e.message : e);
    } finally {
      detailLoading.value = false;
    }
  }

  /** 换源：按书名跨源搜索 */
  async function openSwitch() {
    const d = detail.value;
    if (!d?.title) return;
    switchOpen.value = true;
    switching.value = true;
    switchResults.value = [];
    try {
      await aggregateSearch(d.title, { limit: 20, concurrency: 4 }, (ev) => {
        if (ev.type === 'items' && Array.isArray(ev.items)) {
          for (const it of ev.items as Array<Record<string, unknown>>) {
            if (String(ev.sourceId) === sourceId.value) continue;
            switchResults.value.push({ sourceId: String(ev.sourceId), title: String(it.title ?? ''), payload: it.payload ?? {} });
          }
        }
      });
    } catch (e) {
      detailErr.value = '换源搜索失败：' + String(e instanceof Error ? e.message : e);
    } finally {
      switching.value = false;
    }
  }

  async function switchTo(r: { sourceId: string; payload: unknown }) {
    // 换源前先记住书架条目（换源后键会变），否则续读进度会"凭空消失"
    const fromKey = currentKey.value;
    const entry = shelf.value.find((x) => x.key === fromKey);
    switchOpen.value = false;
    sourceId.value = r.sourceId;
    it0.value = { payload: r.payload };
    reset();
    detailLoading.value = true;
    try {
      const d = (await runAction(r.sourceId, 'detail', { id: JSON.stringify(r.payload ?? {}) })) as ReaderDetail;
      if (d) detail.value = mergeDetail(detail.value, d);
      noteTocLoaded(detail.value?.chapters?.length ?? 0);
      // 书架条目迁到新源，保留已读进度（对齐 Legado 换源会更新 Book 记录）
      if (entry) {
        const toKey = itemKey(r.sourceId, r.payload);
        if (toKey !== fromKey) {
          entry.key = toKey;
          entry.sourceId = r.sourceId;
          entry.payload = r.payload;
          entry.updatedAt = Date.now();
          saveShelf();
        }
      }
    } catch (e) {
      detailErr.value = '换源失败：' + String(e instanceof Error ? e.message : e);
    } finally {
      detailLoading.value = false;
    }
  }

  function setFont(v: number) {
    readerFont.value = v;
    localStorage.setItem('yuedu-reader-font', String(v));
  }
  function setTheme(t: 'dark' | 'sepia') {
    readerTheme.value = t;
    localStorage.setItem('yuedu-reader-theme', t);
  }

  return {
    firstReadableIndex,
    open, sourceId, detail, detailLoading, detailErr, chapter, contentLoading, chapterIdx,
    readerFont, readerTheme, it0, switching, switchResults, switchOpen, shelf,
    watchHistory, watchSorted, recordWatch, removeWatch, clearHistory, recordProgress, bookShelf, videoShelf,
    saveShelf, currentKey, hasInShelf, inCurrentShelf, toggleShelf, removeFromShelf, addToShelf,
    // 书架分组（见 shelf-groups.ts）
    groups, groupsSorted, groupsVisible, groupBookCount, ungroupedCount, shelfSort, setShelfSort,
    createGroup, updateGroup, deleteGroup, moveGroup, setBookGroup, progressPercentOf, noteTocLoaded,
    // `loadDetail` 必须导出：详情浮层的「↻ 刷新」按钮（③-2）要重新拉一次详情/目录
    openDetail, readFirst, openFromDiscover, openShelfBook, loadDetail,
    openChapter, chOffset, openSwitch, switchTo, close, reset,
    // 离线缓存（4-3 的「离线缓存」按钮）
    cacheJob, cacheChapters, cancelCache, countCached, clearCached,
    // 书签（4-4）
    bookmarks, currentBookmarks, addBookmark, removeBookmark, hasBookmarkAt,
    setFont, setTheme,
  };
});
