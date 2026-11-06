/**
 * `#822` B2 HTTP TTS —— **阅读页朗读引擎实现**（把 `/api/tts/speak` 的音频接到现有朗读状态机）。
 *
 * 设计要点：
 *  · 与系统语音（Web Speech）实现同一 `SpeechEngine` 接口 ⇒ 阅读页状态机/高亮/自动换章零改动；
 *  · 每次 `speak()` 只拉**一个分段**的音频（分段由 `read-aloud` store 用内核 `segmentTtsText` 切好）；
 *  · `cancel()` 必须让**在途请求/已加载音频都作废**：换段、暂停、关浮层都可能打断，
 *    晚到的响应绝不能触发 `onEnd`（否则状态机会「自己跳段」）。
 */
import type { SpeechEngine } from '../stores/read-aloud';
import { speakTts, TtsApiError } from './tts';

export interface HttpTtsEngineOptions {
  engineId: string;
  /** 当前语速（0.5~2.0；服务端会再夹一次） */
  speed: () => number;
}

export function createHttpTtsEngine(o: HttpTtsEngineOptions): SpeechEngine {
  let seq = 0;
  let ctrl: AbortController | null = null;
  let audio: HTMLAudioElement | null = null;
  let objectUrl = '';

  const releaseAudio = () => {
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.src = '';
      audio = null;
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = '';
    }
  };

  return {
    available: () => true,
    voices: () => [],
    speak(text, cb) {
      const gen = ++seq;
      ctrl?.abort();
      const c = new AbortController();
      ctrl = c;
      cb.onStart();
      void (async () => {
        try {
          const { blob } = await speakTts(
            { engineId: o.engineId, text, speed: o.speed() },
            c.signal,
          );
          if (gen !== seq || c.signal.aborted) return;

          releaseAudio();
          objectUrl = URL.createObjectURL(blob);
          const a = new Audio(objectUrl);
          audio = a;
          a.onended = () => {
            if (gen !== seq) return;
            releaseAudio();
            cb.onEnd();
          };
          a.onerror = () => {
            if (gen !== seq) return;
            releaseAudio();
            cb.onError('浏览器无法解码这段音频（对方返回的格式可能不对）');
          };
          await a.play();
          if (gen !== seq || c.signal.aborted) releaseAudio();
        } catch (e) {
          if (gen !== seq || c.signal.aborted) return;
          releaseAudio();
          if (e instanceof TtsApiError) {
            cb.onError(e.message);
          } else if (e instanceof DOMException && e.name === 'NotAllowedError') {
            cb.onError('浏览器拦截了自动播放，请点一下播放按钮');
          } else {
            cb.onError(`朗读请求失败：${e instanceof Error ? e.message : String(e)}`);
          }
        }
      })();
    },
    cancel() {
      seq += 1;
      ctrl?.abort();
      ctrl = null;
      releaseAudio();
    },
  };
}
