<script setup lang="ts">
/**
 * **恢复已删除源**对话框（`#269`，用户 2026-10-04）。
 *
 * 样式与交互对齐 `ImportSourcesDialog`（导入源）：独立浮层 + `.dlg-head / .dlg-body / .dlg-foot`
 * 三段式，而不是内嵌在设置行里的临时浮层。
 *
 * ## 数据从哪来
 * 已删除源 = 服务端的「墓碑」集合（`GET /api/sources` 的 `removed`），**只有 id**
 * （墓碑不存名字/内容 ⇒ 列表显示 id；上游同理，见 `source-overlay.ts`）。
 *
 * ## 两个动作的语义（必须在界面上说清）
 *  · **恢复所选**：只清勾选的墓碑 + 重扫源目录 ⇒ 只有这些源回来；未勾选的仍是「可恢复」。
 *  · **清空已删除**：清掉**整个**墓碑列表 ⇒ 对文件源而言，重扫会把它们**全部**拉回来
 *    （文件还在磁盘上）—— 所以这不是「永久删除」，按钮文案与 confirm 都写明这点。
 */
import { computed, ref } from 'vue';
import { useSourcesStore } from '../stores/sources';

const emit = defineEmits<{ (e: 'close'): void; (e: 'restored', n: number): void }>();
const st = useSourcesStore();

/** 勾选的 id（默认全选 —— 多数场景就是要全恢复） */
const checked = ref<Set<string>>(new Set(st.removedIds));
const busy = ref(false);

const allChecked = computed(() => st.removedIds.length > 0 && st.removedIds.every((id) => checked.value.has(id)));
const someChecked = computed(() => st.removedIds.some((id) => checked.value.has(id)));
function toggleAll(): void {
  checked.value = allChecked.value ? new Set() : new Set(st.removedIds);
}
function invert(): void {
  const s = new Set<string>();
  for (const id of st.removedIds) if (!checked.value.has(id)) s.add(id);
  checked.value = s;
}

function toggle(id: string): void {
  const s = new Set(checked.value);
  if (s.has(id)) s.delete(id);
  else s.add(id);
  checked.value = s;
}

async function restoreSelected(): Promise<void> {
  const ids = [...checked.value];
  if (!ids.length) return;
  busy.value = true;
  try {
    const n = await st.doRestoreRemoved(ids);
    emit('restored', n);
  } finally {
    busy.value = false;
  }
}

async function clearAll(): Promise<void> {
  if (!confirm(`清空已删除列表（${st.removedIds.length} 个）？\n\n注意：这些源的文件仍在磁盘上，清空墓碑后重新扫描会把它们全部恢复回来（不是永久删除）。`)) return;
  busy.value = true;
  try {
    const n = await st.doClearRemoved();
    emit('restored', n);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="mask" @click.self="emit('close')">
    <div class="dlg card">
      <div class="dlg-head">
        <b>↺ 恢复已删除的源</b>
        <span class="sub">删除时文件仍留在磁盘上 ⇒ 勾选要恢复的源，确认后重新扫描回来</span>
        <button class="btn mini ghost" style="margin-left: auto" @click="emit('close')">✕</button>
      </div>

      <div class="dlg-body">
        <div class="row">
          <label class="rr-all" title="第一次点击＝全选；再点一次＝全部取消">
            <input
              type="checkbox" class="restore-checkbox" data-restore-all
              :checked="allChecked"
              :indeterminate.prop="someChecked && !allChecked"
              @change="toggleAll"
            />
            <span>全选</span>
          </label>
          <button class="btn sm" data-restore-invert @click="invert">反选</button>
          <span class="hint">已选 {{ checked.size }} / 共 {{ st.removedIds.length }} 条</span>
        </div>

        <div class="tbl-wrap">
          <!-- ★ 只在 checkbox 上绑事件：label 自带「点击文字 ⇒ 触发内部 checkbox」的行为，
               两处都绑会**触发两次**（取消又勾回）—— 探针 V3 实测抓到。 -->
          <label v-for="id in st.removedIds" :key="id" class="rs-row">
            <input type="checkbox" class="restore-check" :value="id" :checked="checked.has(id)" @change="toggle(id)" />
            <span class="mono" :title="id">{{ id }}</span>
          </label>
          <div v-if="!st.removedIds.length" class="hint" style="padding: 8px">没有已删除的源</div>
        </div>

        <div class="note">
          ⚠️ 「清空已删除」= 清掉整个列表 ⇒ 重新扫描会把这些文件源**全部**恢复回来
          （<b>不是永久删除</b>；要彻底删请手动删除磁盘上的源文件）。
        </div>
      </div>

      <div class="dlg-foot">
        <button class="btn sm danger" :disabled="busy || !st.removedIds.length" @click="clearAll">清空已删除</button>
        <span style="flex: 1"></span>
        <button class="btn sm ghost" @click="emit('close')">取消</button>
        <button
          class="btn sm primary" data-restore-commit
          :disabled="busy || checked.size === 0" @click="restoreSelected"
        >{{ busy ? '⟳ 处理中…' : `恢复所选 ${checked.size} 个` }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mask {
  position: fixed; inset: 0; z-index: 90;
  background: rgba(0, 0, 0, 0.55);
  display: flex; align-items: flex-start; justify-content: center;
  padding: 6vh 16px; overflow: auto;
}
.dlg { width: min(640px, 96vw); display: flex; flex-direction: column; box-shadow: var(--shadow); }
.dlg-head {
  display: flex; align-items: center; gap: 10px;
  padding: 12px 16px; border-bottom: 1px solid var(--border); font-size: 14px;
}
.dlg-head .sub { color: var(--muted); font-size: 12px; }
.dlg-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.dlg-foot {
  display: flex; align-items: center; gap: 8px;
  padding: 12px 16px; border-top: 1px solid var(--border);
}
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.hint { font-size: 12px; color: var(--muted); }
.note {
  font-size: 11.5px; line-height: 1.7; color: var(--muted);
  border: 1px dashed var(--border); border-radius: 8px; padding: 8px 10px; background: var(--bg-0);
}
.rr-all { display: inline-flex; gap: 5px; align-items: center; cursor: pointer; font-size: 12px; color: var(--text-1); }
.tbl-wrap { max-height: 260px; overflow: auto; border: 1px solid var(--border); border-radius: 8px; }
.rs-row {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 10px; border-bottom: 1px solid var(--border); cursor: pointer; font-size: 12px;
}
.rs-row:hover { background: var(--bg-2); }
.mono { font-family: var(--mono); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.restore-check, .restore-checkbox { accent-color: var(--brand, #6366f1); cursor: pointer; }
</style>
