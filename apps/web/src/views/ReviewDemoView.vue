<script setup lang="ts">
/**
 * **段评 fixture 演示页**（用户 2026-12-08：先把「统计 → 气泡 → 详情」链路跑通）。
 *
 * 为什么单独一页：源库 944 条源里 `reviewRule` 为 0，没有真实书可挂气泡；
 * 这里用服务端内置 fixture（`/api/review/fixture/*`）把**同一套 API 与交互**跑通，
 * 真实源到位后，只要把数据源从 fixture 换成 `POST /api/sources/:id/review/*` 即可。
 *
 * 交互（对齐 Legado `ReviewDetailDialog`）：
 *  · 正文段落末尾显示角标（条数 > 0 才有）；
 *  · 点角标 → 弹层列出该段评论（头像/昵称/徽章/内容 + 一层回复）；
 *  · 没有段评的段落不显示角标。
 */
import { onMounted, ref } from 'vue';

interface ReviewItem {
  id: string;
  avatar: string;
  name: string;
  badges: string[];
  content: string;
  replies: Array<{ id: string; name: string; content: string }>;
}

const paragraphs = ref<string[]>([]);
/** 段落序号（1 起）→ 条数 */
const counts = ref<Record<string, number>>({});
const detail = ref<ReviewItem[]>([]);
const openAt = ref<number | null>(null);
const loading = ref(true);
const err = ref('');

async function load(): Promise<void> {
  loading.value = true;
  err.value = '';
  try {
    const html = await (await fetch('/api/review/fixture/chapter')).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    paragraphs.value = Array.from(doc.querySelectorAll('.chapter p')).map((p) => p.textContent?.trim() ?? '');

    const r = await fetch('/api/review/fixture/run', { method: 'POST' });
    const j = (await r.json()) as {
      ok?: boolean;
      error?: string;
      summary?: { counts?: Record<string, number> };
      detail?: { items?: ReviewItem[] };
    };
    if (!j.ok) throw new Error(j.error || '取段评失败');
    counts.value = j.summary?.counts ?? {};
    detail.value = j.detail?.items ?? [];
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

function openDetail(i: number): void {
  openAt.value = i;
}

onMounted(() => void load());
</script>

<template>
  <div class="page">
    <div class="card">
      <div class="row-head">
        <h3 style="margin: 0">段评演示（fixture）</h3>
        <span class="sub">统计 → 段落气泡 → 详情（含一层回复）</span>
        <span style="flex: 1"></span>
        <button class="btn sm" :disabled="loading" @click="load">{{ loading ? '加载中…' : '重新加载' }}</button>
      </div>
      <p v-if="err" class="err">{{ err }}</p>

      <div class="paras">
        <p v-for="(t, i) in paragraphs" :key="i" class="para">
          {{ t }}
          <button
            v-if="counts[String(i + 1)]"
            type="button" class="bubble" :data-review-badge="i + 1"
            :title="`本段 ${counts[String(i + 1)]} 条段评`"
            @click="openDetail(i)"
          >{{ counts[String(i + 1)] }}</button>
        </p>
      </div>

      <p v-if="!loading && !paragraphs.length" class="sub">没有正文（fixture 取页失败？）</p>
    </div>

    <!-- 详情弹层 -->
    <div v-if="openAt !== null" class="mask" @click.self="openAt = null">
      <div class="dlg" data-review-detail>
        <div class="dlg-head">
          <b>第 {{ openAt + 1 }} 段 · 段评 {{ detail.length }} 条</b>
          <span style="flex: 1"></span>
          <button class="dlg-x" type="button" aria-label="关闭" title="关闭" @click="openAt = null">✕</button>
        </div>
        <div class="list">
          <div v-for="c in detail" :key="c.id" class="item" :data-review-id="c.id">
            <img v-if="c.avatar" class="av" :src="c.avatar" alt="" />
            <div class="body">
              <div class="line">
                <span class="nm">{{ c.name || '匿名' }}</span>
                <span v-for="b in c.badges" :key="b" class="badge">{{ b }}</span>
              </div>
              <div class="ct">{{ c.content }}</div>
              <div v-for="r in c.replies" :key="r.id" class="reply">
                <span class="nm">{{ r.name || '匿名' }}</span>
                <span class="ct">{{ r.content }}</span>
              </div>
            </div>
          </div>
          <p v-if="!detail.length" class="sub">这一段还没有段评</p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.row-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
.sub { color: var(--muted); font-size: 12.5px; }
.err { color: var(--bad, #e5534b); font-size: 12.5px; }
.paras { line-height: 2.1; font-size: 15px; }
.para { margin: 0 0 10px; }
/* 段落末尾的角标（对齐 Legado 的段评气泡位置：跟在段尾） */
.bubble {
  margin-left: 6px; padding: 0 6px; height: 18px; line-height: 18px; vertical-align: text-top;
  border-radius: 9px; border: 1px solid var(--brand); background: transparent;
  color: var(--brand); font-size: 11.5px; cursor: pointer;
}
.bubble:hover { background: var(--brand); color: var(--on-brand); }

.mask {
  position: fixed; inset: 0; z-index: 1200; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.5); backdrop-filter: blur(10px); padding: 4vh 16px;
}
.dlg {
  width: min(620px, 94vw); max-height: 82vh; background: var(--bg-1);
  border: 1px solid var(--border-strong); border-radius: 12px; display: flex; flex-direction: column; overflow: hidden;
}
.dlg-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--border); }
.list { overflow: auto; padding: 8px 12px; }
.item { display: flex; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--border); }
.av { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; flex: 0 0 auto; }
.body { min-width: 0; }
.line { display: flex; align-items: center; gap: 6px; }
.nm { font-size: 12.5px; color: var(--text-1); font-weight: 600; }
.badge { font-size: 10.5px; color: var(--brand); border: 1px solid var(--brand); border-radius: 4px; padding: 0 4px; }
.ct { font-size: 13px; color: var(--text-0); margin-top: 2px; }
.reply { margin-top: 6px; padding-left: 8px; border-left: 2px solid var(--border); font-size: 12.5px; }
</style>
