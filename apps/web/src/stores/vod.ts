import { defineStore } from 'pinia';
import { ref } from 'vue';

/** 影视详情会话（跨路由传递 payload，F5 丢失则回首页） */
export interface VodDetailSession {
  sourceId: string;
  payload: unknown;
  title: string;
  cover?: string;
}

/** 播放会话 */
export interface VodPlaySession {
  sourceId: string;
  title: string;
  cover?: string;
  /** 选集列表（详情的 chapters） */
  episodes: Array<{ title: string; payload: unknown }>;
  index: number;
  /** 整部影片 payload（写观影历史用） */
  vodPayload: unknown;
}

export const useVodStore = defineStore('vod', () => {
  const detail = ref<VodDetailSession | null>(null);
  const play = ref<VodPlaySession | null>(null);

  function openDetail(s: VodDetailSession) {
    detail.value = s;
  }
  function openPlay(s: VodPlaySession) {
    play.value = s;
  }

  return { detail, play, openDetail, openPlay };
});
