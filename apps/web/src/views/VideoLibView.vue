<script setup lang="ts">
import { useRouter } from 'vue-router';
import { useReaderStore, type ShelfBook, type WatchEntry } from '../stores/reader';
import { useVodStore } from '../stores/vod';

// 封面统一走服务端代理（防盗链 Referer + 源图片解密 + 动图原样透传）——见 utils/img.ts
import { imgSrc } from '../utils/img';
const reader = useReaderStore();
const vod = useVodStore();
const router = useRouter();

function posterClass(i: number): string {
  return 'p' + ((i % 8) + 1);
}
function openWatch(e: WatchEntry) {
  vod.openDetail({ sourceId: e.sourceId, payload: e.payload, title: e.title, cover: e.cover });
  void router.push('/v-detail');
}
function openFav(b: ShelfBook) {
  vod.openDetail({ sourceId: b.sourceId, payload: b.payload, title: b.title, cover: b.cover });
  void router.push('/v-detail');
}
</script>

<template>
  <div>
    <!-- 继续观看（观影历史） -->
    <div class="sec-head">
      <h2>继续观看</h2>
      <span class="sub">影视详情 / 选集时自动记录</span>
    </div>
    <div v-if="reader.watchSorted.length" class="poster-grid">
      <div v-for="(e, i) in reader.watchSorted" :key="e.title" class="pcard">
        <div @click="openWatch(e)">
          <img
            v-if="e.cover" :src="imgSrc(e.cover, { sourceId: e.sourceId, cover: true })" class="poster" alt=""
            @error="($event.target as HTMLImageElement).style.display = 'none'"
          />
          <div v-else class="poster ph" :class="posterClass(i)"><span class="t">{{ e.title }}</span></div>
        </div>
        <div class="pc-title" :title="e.title">{{ e.title }}</div>
        <div class="pc-sub" v-if="e.lastEpisode" :title="e.lastEpisode.title">看到：{{ e.lastEpisode.title }}</div>
        <button class="btn mini danger" style="margin-top: 4px" @click="reader.removeWatch(e)">删除</button>
      </div>
    </div>
    <div v-else class="card empty">观影历史空——去<a href="#/discovery/video"> 影院 </a>找部影视打开详情。</div>

    <!-- 影视收藏 -->
    <div class="sec-head" style="margin-top: 26px">
      <h2>影视收藏（{{ reader.videoShelf.length }}）</h2>
      <span class="sub">详情页点「加入书架」收藏的影视</span>
    </div>
    <div v-if="reader.videoShelf.length" class="poster-grid">
      <div v-for="(b, i) in reader.videoShelf" :key="b.title" class="pcard">
        <div @click="openFav(b)">
          <img
            v-if="b.cover" :src="imgSrc(b.cover, { sourceId: b.sourceId, cover: true })" class="poster" alt=""
            @error="($event.target as HTMLImageElement).style.display = 'none'"
          />
          <div v-else class="poster ph" :class="posterClass(i)"><span class="t">{{ b.title }}</span></div>
        </div>
        <div class="pc-title" :title="b.title">{{ b.title }}</div>
        <div class="pc-sub" v-if="b.lastChapter" :title="b.lastChapter.title">续看：{{ b.lastChapter.title }}</div>
        <button class="btn mini danger" style="margin-top: 4px" @click="reader.removeFromShelf(b)">移出</button>
      </div>
    </div>
    <div v-else class="card empty">暂无影视收藏。</div>
  </div>
</template>

<style scoped>
.pcard { cursor: pointer; }
.pcard:hover .pc-title { color: #a5b1ff; }
.pc-title { font-size: 12.5px; font-weight: 600; margin-top: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-sub { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
