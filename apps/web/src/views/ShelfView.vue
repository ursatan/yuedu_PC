<script setup lang="ts">
/**
 * ShelfView —— 我的书架（左分组 / 右书格）
 *
 * 本轮（用户实测 ①）按 Legado 的书架分组模型重做左栏：
 *   · 顶部「我的书架」右侧 → **分组管理**按钮 → 浮层（新建 / 分组排序 / 编辑 / 删除）
 *   · 左栏列表：**全部分组 / 未分组 / 各分组 / ＋新建分组**
 *   · 每个分组有自己的**组内书籍排序**；`跟随全局` 的分组用左栏底部的全局排序
 *   · 书卡 hover 增加「分组」→ 与「加入书架」同一个对话框（改分组）
 *
 * 分组模型（字段 / bookSort 取值 / 未分组判据 / groupId 分配）全部照 Legado，
 * 说明见 `apps/web/src/shelf-groups.ts` 顶部；存储暂时仍是 localStorage（Phase 1.4 待迁移）。
 */
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useReaderStore, type ShelfBook } from '../stores/reader';
import {
  BOOK_SORT_OPTIONS, SHELF_ALL, SHELF_UNGROUPED, bookSortLabel, isInGroup, isUngrouped,
  resolveBookSort, sortBooks, type ShelfGroup,
} from '../shelf-groups';
import ShelfGroupManager from '../components/ShelfGroupManager.vue';
import GroupEditDialog from '../components/GroupEditDialog.vue';
import AddToShelfDialog from '../components/AddToShelfDialog.vue';

// 封面统一走服务端代理（防盗链 Referer + 源图片解密 + 动图原样透传）——见 utils/img.ts
import { imgSrc } from '../utils/img';

const router = useRouter();
const reader = useReaderStore();

/** 分组管理浮层 / 新建分组对话框 / 改分组对话框 */
const managerOpen = ref(false);
const newGroupOpen = ref(false);
const regroupTarget = ref<ShelfBook | null>(null);

/** 左栏底部「＋ 新建分组」：建完**直接切到新分组**（否则新建完看不到效果，像没成功） */
function onCreateGroup(p: { groupName: string; bookSort: number; show: boolean }): void {
  const g = reader.createGroup(p.groupName, p.bookSort, p.show);
  newGroupOpen.value = false;
  if (g) activeGroupId.value = g.groupId;
}

/**
 * 当前选中的分组（`SHELF_ALL` / `SHELF_UNGROUPED` / 用户分组 id）。
 * 持久化：切到别的页面再回来仍停在原分组（Legado 也记最近分组）。
 */
const ACTIVE_KEY = 'yuedu-shelf-active-group';
const activeGroupId = ref<number>(Number(localStorage.getItem(ACTIVE_KEY) ?? String(SHELF_ALL)));
watch(activeGroupId, (v) => localStorage.setItem(ACTIVE_KEY, String(v)));
// 分组被删掉/隐藏后不能停在幽灵分组上
watch(
  () => reader.groupsSorted.map((g) => g.groupId).join(','),
  () => {
    const id = activeGroupId.value;
    if (id > 0 && !reader.groupsSorted.some((g) => g.groupId === id)) activeGroupId.value = SHELF_ALL;
  },
);

const bookCount = computed(() => reader.bookShelf.length);
/** 当前分组对象（虚拟分组为 null） */
const activeGroup = computed<ShelfGroup | null>(
  () => reader.groupsSorted.find((g) => g.groupId === activeGroupId.value) ?? null,
);
const activeGroupName = computed(() => {
  if (activeGroupId.value === SHELF_ALL) return '全部分组';
  if (activeGroupId.value === SHELF_UNGROUPED) return '未分组';
  return activeGroup.value?.groupName ?? '全部分组';
});
/** 实际生效的排序：用户组按自己的 `bookSort`（<0 = 跟随全局） */
const effectiveSort = computed(() =>
  resolveBookSort(activeGroup.value ? activeGroup.value.bookSort : reader.shelfSort),
);
const sortHint = computed(() =>
  activeGroup.value && activeGroup.value.bookSort >= 0
    ? `该分组固定为「${bookSortLabel(activeGroup.value.bookSort)}」`
    : `跟随全局：${bookSortLabel(reader.shelfSort)}`,
);

const filteredBooks = computed(() => {
  const id = activeGroupId.value;
  const all = reader.bookShelf;
  const list =
    id === SHELF_ALL
      ? all
      : id === SHELF_UNGROUPED
        ? all.filter((b) => isUngrouped(b.group, reader.groups))
        : all.filter((b) => isInGroup(b.group, id));
  // ⚠️ sortBooks 只排序、不复制元素（书架的移除按引用相等判断，见 shelf-groups.ts 注释）
  return sortBooks(list, effectiveSort.value, reader.progressPercentOf);
});

/** 左栏条目：全部分组 / 未分组 / 各（可见）分组 */
const groupRows = computed(() => [
  { id: SHELF_ALL, name: '全部分组', icon: '≡', count: bookCount.value, hint: '' },
  { id: SHELF_UNGROUPED, name: '未分组', icon: '○', count: reader.ungroupedCount, hint: '' },
  ...reader.groupsVisible.map((g) => ({
    id: g.groupId,
    name: g.groupName,
    icon: '▣',
    count: reader.groupBookCount(g.groupId),
    hint: bookSortLabel(g.bookSort),
  })),
]);

function posterClass(i: number): string {
  return 'p' + ((i % 8) + 1);
}
/** 来源内容类型标记（引擎契约 `kind`，对齐 Legado BookSourceType）：
 *  2=image(漫画) / 1=audio(有声) / 3=file(文件)。'book' 是默认值，不显示标记。 */
const KIND_TAG: Record<string, { text: string; cls: string }> = {
  image: { text: '漫', cls: 'orange' },
  audio: { text: '听', cls: 'cy' },
  file: { text: '文', cls: 'green' },
  video: { text: '影', cls: 'gold' },
  article: { text: '报', cls: 'acc' },
};
function kindTag(kind?: string): { text: string; cls: string } | null {
  return kind ? (KIND_TAG[kind] ?? null) : null;
}
/** 相对时间（对齐 OmniFlow 书架卡片的「最近阅读」时间显示） */
function fmtAgo(ts?: number): string {
  if (!ts) return '';
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`;
  return new Date(ts).toLocaleDateString();
}
/** 展示行：把「类型标记 / 相对时间 / 所在分组」预先算好 */
const rows = computed(() =>
  filteredBooks.value.map((book) => ({
    book,
    tag: kindTag(book.kind),
    when: fmtAgo(book.updatedAt),
    // 一本书可属多组（位掩码）；这里列出全部组名，用户才知道它在哪
    groups: reader.groupsSorted.filter((g) => isInGroup(book.group, g.groupId)).map((g) => g.groupName),
  })),
);

function openReader(b: ShelfBook) {
  void reader.openShelfBook(b); // 续读：自动到最后阅读章节
}
function openDetail(b: ShelfBook) {
  void reader.openShelfBook({ ...b, lastChapter: undefined, lastIdx: undefined }); // 停详情页
}
/** 改分组：复用「加入书架」对话框（预选当前分组） */
function openRegroup(b: ShelfBook) {
  regroupTarget.value = b;
}
function onRegroup(groupId: number) {
  const b = regroupTarget.value;
  if (b) reader.setBookGroup(b, groupId);
  regroupTarget.value = null;
}
/** 改分组对话框的预选值：0 = 未分组；多组时取第一个（位掩码仍完整保留） */
const regroupInitial = computed(() => {
  const b = regroupTarget.value;
  if (!b) return 0;
  return reader.groupsSorted.find((g) => isInGroup(b.group, g.groupId))?.groupId ?? 0;
});
// Esc 由各个浮层**自己**处理（一次 Esc 只关最上面那层）：
//   `ShelfGroupManager` 内部再叠 `GroupEditDialog`，所以那边用「有没有开对话框」做闸门。
</script>

<template>
  <div class="bs-layout">
    <!-- 空态 -->
    <div v-if="!bookCount" class="empty-state card">
      <div class="empty-icon">📚</div>
      <h2>你的书架空空如也</h2>
      <p>从 <b>书院发现</b> 或 <b>全局搜索</b> 找到书籍后，进入详情页点击「加入书架」即可开始积累你的藏书。</p>
      <div class="empty-btns">
        <button class="empty-btn primary" @click="router.push('/discovery/books')">前往书院发现 →</button>
        <button class="empty-btn" @click="router.push('/search')">去搜索书籍 →</button>
      </div>
    </div>

    <template v-else>
      <!-- 左：分组 -->
      <div class="bs-side card">
        <div class="bs-head">
          <div class="bs-title">我的书架<span>共 {{ bookCount }} 本</span></div>
          <!-- ①-1：分组管理入口 -->
          <button class="bs-manage" title="分组管理：新建 / 排序 / 编辑 / 删除" @click="managerOpen = true">⚙ 分组管理</button>
        </div>
        <div class="bs-sep"></div>
        <div class="bs-body">
          <div
            v-for="g in groupRows" :key="g.id" class="bs-row"
            :class="{ on: activeGroupId === g.id }" :title="g.hint" @click="activeGroupId = g.id"
          >
            <span class="ic">{{ g.icon }}</span>
            <span class="nm">{{ g.name }}</span>
            <span v-if="g.hint" class="bs-rowhint">{{ g.hint }}</span>
            <em>{{ g.count }}</em>
          </div>
          <!-- ①-2：底部新建分组 → 直接弹「新建分组」对话框（与分组管理里的新建同一个） -->
          <button class="bs-new" @click="newGroupOpen = true">＋ 新建分组</button>
        </div>
        <div class="bs-sep"></div>
        <div class="bs-foot">
          <span>全局排序</span>
          <select
            :value="reader.shelfSort" :disabled="!!activeGroup && activeGroup.bookSort >= 0"
            :title="sortHint" @change="reader.setShelfSort(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="o in BOOK_SORT_OPTIONS.filter((x) => x.value >= 0)" :key="o.value" :value="o.value">
              {{ o.label }}
            </option>
          </select>
        </div>
        <div class="bs-foot-hint">{{ sortHint }}</div>
      </div>

      <!-- 右：书格 -->
      <div class="bs-main card">
        <div class="bm-head">
          <h2>{{ activeGroupName }}</h2>
          <span class="sub">{{ filteredBooks.length }} 本 · 点击封面续读</span>
        </div>
        <div class="bs-sep"></div>
        <div class="bm-body">
          <div v-if="!filteredBooks.length" class="content-empty">
            <div class="ce-icon">🗂️</div>
            <p v-if="activeGroupId === SHELF_UNGROUPED">没有未分组的书籍 —— 都归好组了。</p>
            <p v-else-if="activeGroupId > 0">该分组下暂无书籍：在书卡的「分组」里把书放进来吧。</p>
            <p v-else>书架还没有书。</p>
          </div>
          <div v-else class="book-grid">
            <div v-for="(r, i) in rows" :key="r.book.title" class="book-card">
              <div class="poster" :class="posterClass(i)">
                <img
                  v-if="r.book.cover" class="poster-img" :src="imgSrc(r.book.cover, { sourceId: r.book.sourceId, cover: true })" alt="" loading="lazy"
                  @error="($event.target as HTMLImageElement).style.display = 'none'"
                />
                <div class="ph">
                  <div class="t">{{ r.book.title }}</div>
                  <div class="s">{{ r.book.author ?? '' }}</div>
                </div>
                <div class="cover-actions">
                  <button class="cover-btn ghost" @click.stop="openDetail(r.book)">ⓘ 详情</button>
                  <button class="cover-btn ghost" @click.stop="openRegroup(r.book)">⇄ 分组</button>
                  <button class="cover-btn primary" @click.stop="openReader(r.book)">▶ {{ r.book.lastChapter ? '继续' : '开始' }}</button>
                </div>
              </div>
              <div class="nm" :title="r.book.lastChapter?.title">
                {{ r.book.title }}
                <span v-if="r.tag" class="tag" :class="r.tag.cls">{{ r.tag.text }}</span>
                <button class="rm" title="移出书架" @click.stop="reader.removeFromShelf(r.book)">×</button>
              </div>
              <div class="au">{{ r.book.lastChapter ? `读到：${r.book.lastChapter.title}` : (r.book.author ?? '未开始阅读') }}</div>
              <div v-if="r.when" class="au dim" :title="r.groups.length ? '分组：' + r.groups.join('、') : '未分组'">
                {{ r.when }}<template v-if="r.groups.length"> · {{ r.groups.join('、') }}</template>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <ShelfGroupManager v-if="managerOpen" @close="managerOpen = false" />
    <GroupEditDialog
      v-if="newGroupOpen" title="新建分组"
      @submit="onCreateGroup" @close="newGroupOpen = false"
    />
    <AddToShelfDialog
      v-if="regroupTarget"
      title="修改分组" confirm-text="确定" :initial-group-id="regroupInitial"
      :book-title="regroupTarget.title"
      @confirm="onRegroup" @close="regroupTarget = null"
    />
  </div>
</template>

<style scoped>
.bs-layout { display: grid; grid-template-columns: 230px 1fr; gap: 16px; align-items: start; }

/* 空态 */
.empty-state { text-align: center; padding: 70px 30px; }
.empty-icon { font-size: 54px; margin-bottom: 12px; }
.empty-state h2 { margin: 0 0 8px; }
.empty-state p { color: var(--muted); font-size: 13px; max-width: 460px; margin: 0 auto 20px; line-height: 1.7; }
.empty-btns { display: flex; gap: 10px; justify-content: center; }
.empty-btn { padding: 9px 18px; border-radius: 9px; border: 1px solid var(--line2); background: var(--bg-3); color: var(--text); font-size: 13px; cursor: pointer; }
.empty-btn.primary { background: linear-gradient(135deg, var(--acc), #8b5cf6); border: none; color: #fff; }
.empty-btn.primary:hover { box-shadow: 0 4px 18px var(--acc-glow); }

/* 左分组 */
.bs-side { padding: 14px 10px; }
.bs-head { padding: 0 6px; display: flex; align-items: flex-start; gap: 8px; }
.bs-title { font-size: 14px; font-weight: 700; flex: 1; min-width: 0; }
.bs-title span { display: block; font-size: 11px; color: var(--muted); font-weight: 400; margin-top: 3px; }
.bs-manage {
  flex: none; padding: 5px 9px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--line); background: var(--bg-3); color: var(--text-1);
  font-size: 11.5px; font-family: var(--font);
}
.bs-manage:hover { border-color: var(--acc-dim); color: var(--text-0); }
.bs-sep { height: 1px; background: var(--border); margin: 10px 4px; }
.bs-body { display: flex; flex-direction: column; gap: 2px; }
.bs-row {
  display: flex; align-items: center; gap: 9px;
  padding: 9px 10px; border-radius: 8px; cursor: pointer;
  font-size: 13px; color: var(--text-1);
}
.bs-row:hover { background: var(--bg-3); }
.bs-row.on { background: var(--brand-soft); color: #fff; }
.bs-row .ic { width: 20px; text-align: center; flex: none; }
.bs-row .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bs-rowhint { font-size: 10px; color: var(--faint); flex: none; }
.bs-row.on .bs-rowhint { color: rgba(255, 255, 255, 0.7); }
.bs-row em { font-style: normal; font-size: 11px; color: var(--muted); background: var(--bg-3); border-radius: 999px; padding: 1px 8px; flex: none; }
.bs-row.on em { background: rgba(255, 255, 255, 0.15); color: #fff; }
.bs-new {
  margin: 6px 2px 0; padding: 8px 10px; border-radius: 8px; cursor: pointer;
  border: 1px dashed var(--border-strong); background: transparent;
  color: var(--text-1); font-size: 12.5px; font-family: var(--font); text-align: left;
}
.bs-new:hover { border-color: var(--acc-dim); color: var(--text-0); }
.bs-foot { display: flex; align-items: center; gap: 8px; padding: 0 6px; font-size: 12px; color: var(--muted); }
.bs-foot select { flex: 1; min-width: 0; background: var(--bg-3); border: 1px solid var(--border); border-radius: 7px; color: var(--text); padding: 5px 8px; font-size: 12px; outline: none; }
.bs-foot select:disabled { opacity: 0.5; }
.bs-foot-hint { padding: 6px 6px 0; font-size: 10.5px; color: var(--faint); line-height: 1.5; }

/* 右书格 */
.bs-main { padding: 14px 16px; }
.bm-head { display: flex; align-items: baseline; gap: 10px; }
.bm-head h2 { margin: 0; font-size: 16px; }
.bm-head .sub { font-size: 12px; color: var(--muted); }
.bm-body { margin-top: 12px; }
.content-empty { text-align: center; padding: 50px 0; color: var(--muted); font-size: 13px; }
.ce-icon { font-size: 40px; margin-bottom: 8px; }
.book-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 16px; }
.book-card { min-width: 0; }
.book-card .poster { position: relative; aspect-ratio: 2 / 3; border-radius: 10px; overflow: hidden; cursor: pointer; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35); transition: transform 0.2s; background: var(--bg-3); }
.book-card .poster:hover { transform: translateY(-4px); }
.poster-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.book-card .poster .ph { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: flex-end; padding: 10px; }
.book-card .poster .ph .t { font-size: 13px; font-weight: 800; text-shadow: 0 2px 6px rgba(0, 0, 0, 0.6); line-height: 1.25; }
.book-card .poster .ph .s { font-size: 10.5px; opacity: 0.75; margin-top: 3px; }
.cover-actions {
  position: absolute; left: 0; right: 0; bottom: 0;
  display: flex; gap: 4px; padding: 8px;
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.72), transparent);
  opacity: 0; transition: opacity 0.18s;
}
.book-card .poster:hover .cover-actions { opacity: 1; }
.cover-btn { flex: 1; padding: 5px 0; border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.25); background: rgba(255, 255, 255, 0.12); color: #fff; font-size: 11px; cursor: pointer; backdrop-filter: blur(4px); white-space: nowrap; }
.cover-btn.primary { background: var(--brand); border-color: var(--brand); }
.cover-btn:hover { filter: brightness(1.15); }
.book-card .nm {
  font-size: 12.5px; font-weight: 600; margin-top: 7px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  display: flex; align-items: center;
}
.book-card .nm .tag { flex: none; margin-left: 5px; }
.book-card .nm .rm {
  margin-left: auto; border: none; background: none; color: var(--muted);
  font-size: 14px; cursor: pointer; padding: 0 2px; line-height: 1;
}
.book-card .nm .rm:hover { color: var(--red); }
.book-card .au { font-size: 11px; color: var(--muted); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.book-card .au.dim { color: var(--faint); font-size: 10.5px; }

@media (max-width: 1000px) {
  .bs-layout { grid-template-columns: 1fr; }
}
</style>
