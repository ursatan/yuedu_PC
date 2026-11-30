<script setup lang="ts">
/**
 * TVBox 源的浏览/测试/观看（`#891`）
 *
 * 用户报障：TVBox 源导入后在界面上**没有任何入口**，无法浏览、测试、观看。
 *
 * 实现走既有的 `/api/run`（`runAction`）——它本来就能按 `sourceId + action` 调任意引擎，
 * 所以这里不需要新端点，只补界面：分类 → 列表 → 详情选集 → 播放。
 *
 * 三个真实的约束：
 * 1. **首页可能只给分类不给片子**（spider 常见）⇒ 自动选中第一个分类并拉一次列表；
 * 2. `payload.tid` 是分类、`payload.vodId` 是详情 id，两者不能混（用错会得到空详情）；
 * 3. 播放在 `parse>0` 时会被引擎拒绝（需要外部解析接口），此时把原因照实显示，不假装能播。
 */
import { computed, onMounted, ref } from 'vue';

import { runAction } from '../api';
import MediaPlayer from './MediaPlayer.vue';

const props = defineProps<{ sourceId: string; name: string }>();
const emit = defineEmits<{ (e: 'close'): void }>();

interface Card { id: string; title: string; cover?: string; subtitle?: string; tid?: string; vodId?: string }
interface Chapter { title: string; flag?: string; url?: string }

const loading = ref(false);
const err = ref('');
/** 当前在哪个视图：home（分类+列表）/ detail（选集）/ play（播放） */
const view = ref<'home' | 'detail' | 'play'>('home');
const classes = ref<Array<{ tid: string; name: string }>>([]);
const items = ref<Card[]>([]);
const activeTid = ref('');
const detailTitle = ref('');
const chapters = ref<Chapter[]>([]);
const playing = ref<{ url: string; format: string; title: string } | null>(null);
const hint = ref('');

function pickCards(raw: unknown): Card[] {
  const arr = Array.isArray(raw) ? raw : [];
  return arr
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => {
      const p = (x['payload'] ?? {}) as Record<string, unknown>;
      return {
        id: String(p['id'] ?? x['id'] ?? ''),
        title: String(x['title'] ?? ''),
        ...(typeof x['cover'] === 'string' ? { cover: x['cover'] } : {}),
        ...(typeof x['subtitle'] === 'string' ? { subtitle: x['subtitle'] } : {}),
        ...(typeof p['tid'] === 'string' ? { tid: p['tid'] } : {}),
        ...(typeof p['vodId'] === 'string' ? { vodId: p['vodId'] } : {}),
      };
    })
    .filter((c) => c.title);
}

async function call(action: string, opts: Record<string, unknown> = {}): Promise<Record<string, unknown> | undefined> {
  loading.value = true;
  err.value = '';
  try {
    const r = (await runAction(props.sourceId, action, opts as never)) as Record<string, unknown>;
    const e = r?.['error'] as { message?: string } | undefined;
    if (e) err.value = String(e.message ?? '引擎返回错误');
    return r;
  } catch (ex) {
    err.value = ex instanceof Error ? ex.message : String(ex);
    return undefined;
  } finally {
    loading.value = false;
  }
}

/** 首页：拿分类 + 片子；只给分类就自动进第一个分类 */
async function loadHome(): Promise<void> {
  view.value = 'home';
  const r = await call('home', { page: 1 });
  if (!r) return;
  hint.value = String(r['hint'] ?? '');
  items.value = pickCards(r['items']);
  classes.value = items.value
    .filter((c) => c.tid)
    .map((c) => ({ tid: c.tid as string, name: c.title }));
  items.value = items.value.filter((c) => !c.tid);

  if (!items.value.length && classes.value.length) {
    await loadCategory(classes.value[0]!.tid);
  }
}

async function loadCategory(tid: string): Promise<void> {
  activeTid.value = tid;
  const r = await call('category', { page: 1, extra: { tid } });
  if (!r) return;
  hint.value = String(r['hint'] ?? '');
  items.value = pickCards(r['items']);
}

async function openDetail(card: Card): Promise<void> {
  const vodId = card.vodId ?? card.id;
  if (!vodId) return;
  const r = await call('detail', { id: vodId, extra: { vodId } });
  if (!r) return;
  view.value = 'detail';
  detailTitle.value = String(r['title'] ?? card.title);
  const chs = Array.isArray(r['chapters']) ? (r['chapters'] as Record<string, unknown>[]) : [];
  chapters.value = chs.map((c) => {
    const p = (c['payload'] ?? {}) as Record<string, unknown>;
    return {
      title: String(c['title'] ?? ''),
      ...(typeof p['flag'] === 'string' ? { flag: p['flag'] } : {}),
      ...(typeof p['url'] === 'string' ? { url: p['url'] } : {}),
    };
  });
  const tocError = r['tocError'];
  if (typeof tocError === 'string' && tocError) err.value = tocError;
}

async function openPlay(ch: Chapter): Promise<void> {
  if (!ch.url) return;
  const r = await call('play', { id: ch.url, extra: { flag: ch.flag ?? '', url: ch.url } });
  if (!r) return;
  const url = String(r['url'] ?? '');
  if (!url) {
    err.value = '没有解析出播放地址';
    return;
  }
  playing.value = { url, format: String(r['format'] ?? 'unknown'), title: ch.title };
  view.value = 'play';
}

const titleText = computed(() => (view.value === 'detail' ? detailTitle.value : props.name));

onMounted(() => {
  void loadHome();
});
</script>

<template>
  <div class="tb-mask" @click.self="emit('close')">
    <div class="tb">
      <div class="tb-head">
        <span class="tb-title">{{ titleText }}</span>
        <button v-if="view !== 'home'" class="tb-btn" @click="view = 'home'">← 返回列表</button>
        <span class="sp" />
        <span v-if="loading" class="tb-loading">加载中…</span>
        <button class="tb-btn" @click="emit('close')">关闭</button>
      </div>

      <div v-if="err" class="tb-err">{{ err }}</div>
      <div v-else-if="hint && !items.length" class="tb-hint">{{ hint }}</div>

      <!-- 分类 -->
      <div v-if="view === 'home' && classes.length" class="tb-classes">
        <button
          v-for="c in classes" :key="c.tid" class="tb-chip"
          :class="{ on: c.tid === activeTid }" @click="loadCategory(c.tid)"
        >{{ c.name }}</button>
      </div>

      <!-- 列表 -->
      <div v-if="view === 'home'" class="tb-grid">
        <button v-for="c in items" :key="c.id + c.title" class="tb-card" @click="openDetail(c)">
          <img v-if="c.cover" :src="c.cover" alt="" loading="lazy" referrerpolicy="no-referrer" />
          <span class="tb-poster" v-else />
          <span class="tb-name">{{ c.title }}</span>
          <span v-if="c.subtitle" class="tb-sub">{{ c.subtitle }}</span>
        </button>
        <div v-if="!items.length && !loading" class="tb-empty">这个分类没有内容</div>
      </div>

      <!-- 选集 -->
      <div v-else-if="view === 'detail'" class="tb-eps">
        <button v-for="(ch, i) in chapters" :key="i" class="tb-chip" @click="openPlay(ch)">
          {{ ch.title || `第${i + 1}集` }}
        </button>
        <div v-if="!chapters.length" class="tb-empty">没有解析到剧集（原因见上方提示）</div>
      </div>

      <!-- 播放 -->
      <div v-else class="tb-play">
        <div class="tb-play-t">{{ playing?.title }}</div>
        <MediaPlayer
          v-if="playing" :src="playing.url" :format="playing.format" :source-id="sourceId"
          @error="(m: string) => (err = m)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tb-mask { position: fixed; inset: 0; background: rgba(0, 0, 0, .45); display: flex; align-items: center; justify-content: center; z-index: 80; }
.tb { width: min(980px, 94vw); height: min(86vh, 820px); background: var(--bg); border-radius: 12px; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--border); }
.tb-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.tb-title { font-weight: 600; }
.sp { flex: 1; }
.tb-btn { padding: 4px 10px; font-size: 12px; border-radius: 6px; background: var(--bg-2); border: 1px solid var(--border); color: var(--text-1); cursor: pointer; }
.tb-btn:hover { border-color: var(--acc); color: var(--acc); }
.tb-loading { font-size: 12px; color: var(--muted); }
.tb-err { margin: 10px 14px; padding: 8px 10px; font-size: 12.5px; line-height: 1.6; color: var(--danger, #d33); background: var(--bg-2); border-radius: 8px; }
.tb-hint { margin: 10px 14px; font-size: 12.5px; color: var(--muted); }
.tb-classes { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 14px 4px; }
.tb-chip { padding: 4px 10px; font-size: 12px; border-radius: 999px; background: var(--bg-2); border: 1px solid var(--border); color: var(--text-1); cursor: pointer; }
.tb-chip.on, .tb-chip:hover { border-color: var(--acc); color: var(--acc); }
.tb-grid { flex: 1; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 12px; padding: 12px 14px; align-content: start; }
.tb-card { display: flex; flex-direction: column; gap: 4px; background: none; border: none; padding: 0; cursor: pointer; text-align: left; }
.tb-card img, .tb-poster { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 8px; background: var(--bg-2); border: 1px solid var(--border); }
.tb-card:hover img, .tb-card:hover .tb-poster { border-color: var(--acc); }
.tb-name { font-size: 12.5px; color: var(--text-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tb-sub { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tb-eps { flex: 1; overflow-y: auto; display: flex; flex-wrap: wrap; gap: 6px; padding: 12px 14px; align-content: start; }
.tb-play { flex: 1; display: flex; flex-direction: column; padding: 10px 14px; }
.tb-play-t { font-size: 13px; color: var(--muted); margin-bottom: 8px; }
.tb-empty { grid-column: 1 / -1; font-size: 12.5px; color: var(--muted); padding: 16px 0; }
</style>
