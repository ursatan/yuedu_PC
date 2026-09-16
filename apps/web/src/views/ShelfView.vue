<script setup lang="ts">
/**
 * ShelfView —— 复用 OmniFlow BookShelfView 骨架（左分组 / 右书格 + 悬浮操作）
 * 数据接 YueDu 书架（reader.bookShelf，含续读进度）
 */
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useReaderStore, type ShelfBook } from '../stores/reader';

const router = useRouter();
const reader = useReaderStore();
const activeGroup = ref('all');
const sort = ref('recent');

const bookCount = computed(() => reader.bookShelf.length);
const groups = computed(() => [
  { id: 'all', name: '全部', icon: '📚', count: bookCount.value },
  { id: 'reading', name: '在读', icon: '📖', count: reader.bookShelf.filter((b) => b.lastChapter).length },
  { id: 'unread', name: '未读', icon: '🆕', count: reader.bookShelf.filter((b) => !b.lastChapter).length },
]);
const activeGroupName = computed(() => groups.value.find((g) => g.id === activeGroup.value)?.name ?? '全部');

const filteredBooks = computed(() => {
  let list = reader.bookShelf.slice();
  if (activeGroup.value === 'reading') list = list.filter((b) => b.lastChapter);
  else if (activeGroup.value === 'unread') list = list.filter((b) => !b.lastChapter);
  if (sort.value === 'recent') list.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  else if (sort.value === 'name') list.sort((a, b) => a.title.localeCompare(b.title, 'zh'));
  else if (sort.value === 'progress') list.sort((a, b) => (b.lastChapter ? 1 : 0) - (a.lastChapter ? 1 : 0));
  return list;
});

function posterClass(i: number): string {
  return 'p' + ((i % 8) + 1);
}
function openReader(b: ShelfBook) {
  void reader.openShelfBook(b); // 续读：自动到最后阅读章节
}
function openDetail(b: ShelfBook) {
  void reader.openShelfBook({ ...b, lastChapter: undefined, lastIdx: undefined }); // 停详情页
}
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
        </div>
        <div class="bs-sep"></div>
        <div class="bs-body">
          <div v-for="g in groups" :key="g.id" class="bs-row" :class="{ on: activeGroup === g.id }" @click="activeGroup = g.id">
            <span class="ic">{{ g.icon }}</span>
            <span class="nm">{{ g.name }}</span>
            <em>{{ g.count }}</em>
          </div>
        </div>
        <div class="bs-sep"></div>
        <div class="bs-foot">
          <span>排序</span>
          <select v-model="sort">
            <option value="recent">最近阅读</option>
            <option value="name">书名 A-Z</option>
            <option value="progress">进度优先</option>
          </select>
        </div>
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
            <p>该分组下暂无书籍，试试 <b>全部</b> 分组吧。</p>
          </div>
          <div v-else class="book-grid">
            <div v-for="(b, i) in filteredBooks" :key="b.title" class="book-card">
              <div class="poster" :class="posterClass(i)">
                <img
                  v-if="b.cover" class="poster-img" :src="b.cover" alt="" loading="lazy"
                  @error="($event.target as HTMLImageElement).style.display = 'none'"
                />
                <div class="ph">
                  <div class="t">{{ b.title }}</div>
                  <div class="s">{{ b.author ?? '' }}</div>
                </div>
                <div class="cover-actions">
                  <button class="cover-btn ghost" @click.stop="openDetail(b)">ⓘ 详情</button>
                  <button class="cover-btn primary" @click.stop="openReader(b)">▶ {{ b.lastChapter ? '继续' : '开始' }}</button>
                </div>
              </div>
              <div class="nm" :title="b.lastChapter?.title">
                {{ b.title }}
                <button class="rm" title="移出书架" @click.stop="reader.removeFromShelf(b)">×</button>
              </div>
              <div class="au">{{ b.lastChapter ? `读到：${b.lastChapter.title}` : (b.author ?? '未开始阅读') }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>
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
.bs-head { padding: 0 6px; }
.bs-title { font-size: 14px; font-weight: 700; }
.bs-title span { display: block; font-size: 11px; color: var(--muted); font-weight: 400; margin-top: 3px; }
.bs-sep { height: 1px; background: var(--border); margin: 10px 4px; }
.bs-body { display: flex; flex-direction: column; gap: 2px; }
.bs-row {
  display: flex; align-items: center; gap: 9px;
  padding: 9px 10px; border-radius: 8px; cursor: pointer;
  font-size: 13px; color: var(--text-1);
}
.bs-row:hover { background: var(--bg-3); }
.bs-row.on { background: var(--brand-soft); color: #fff; }
.bs-row .ic { width: 20px; text-align: center; }
.bs-row .nm { flex: 1; }
.bs-row em { font-style: normal; font-size: 11px; color: var(--muted); background: var(--bg-3); border-radius: 999px; padding: 1px 8px; }
.bs-row.on em { background: rgba(255, 255, 255, 0.15); color: #fff; }
.bs-foot { display: flex; align-items: center; gap: 8px; padding: 0 6px; font-size: 12px; color: var(--muted); }
.bs-foot select { flex: 1; background: var(--bg-3); border: 1px solid var(--border); border-radius: 7px; color: var(--text); padding: 5px 8px; font-size: 12px; outline: none; }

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
  display: flex; gap: 6px; padding: 8px;
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.72), transparent);
  opacity: 0; transition: opacity 0.18s;
}
.book-card .poster:hover .cover-actions { opacity: 1; }
.cover-btn { flex: 1; padding: 5px 0; border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.25); background: rgba(255, 255, 255, 0.12); color: #fff; font-size: 11px; cursor: pointer; backdrop-filter: blur(4px); }
.cover-btn.primary { background: var(--brand); border-color: var(--brand); }
.cover-btn:hover { filter: brightness(1.15); }
.book-card .nm {
  font-size: 12.5px; font-weight: 600; margin-top: 7px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  display: flex; align-items: center;
}
.book-card .nm .rm {
  margin-left: auto; border: none; background: none; color: var(--muted);
  font-size: 14px; cursor: pointer; padding: 0 2px; line-height: 1;
}
.book-card .nm .rm:hover { color: var(--red); }
.book-card .au { font-size: 11px; color: var(--muted); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media (max-width: 1000px) {
  .bs-layout { grid-template-columns: 1fr; }
}
</style>
