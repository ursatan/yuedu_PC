<!--
  R64（B4 数据与日志治理）**数据与保留期**面板。

  回答一个用户真会问的问题：「这台机器上 `data/` 到底占了什么」。
  与「缓存治理」（`CacheGovernancePanel`）的分工：
   · 缓存治理 = 配额够不够（四类缓存 + 条数/字节上限，可调）；
   · 本面板   = 磁盘上是什么（缓存 / 音频 / 日志 / 正文块 / 数据库五组，只读 + 一键清扫过期）。
  两组数**允许不相等**（缓存目录里可能有已判过期、尚未被扫掉的文件），所以不合并。

  按钮口径：「立即清理过期」调的是服务端**同一份** `sweepRetention`（启动后 90s / 每 24h 那轮），
  只删超过保留期（日志 7 天 / 缓存与正文块 90 天）的文件，删了多少当场返回并落在审计行里。
-->
<template>
  <div class="maint">
    <h3>数据与保留期</h3>
    <div class="sh-sub">
      过期文件<b>自动清理</b>：日志保留 {{ retention.logDays }} 天、缓存与正文块保留 {{ retention.cacheDays }} 天
      （服务启动后 90 秒跑一轮，之后每 24 小时一轮；每轮都在 <code>logs/audit-*.jsonl</code> 留一行审计）。
    </div>

    <p v-if="unavailable" class="maint-banner err" data-maint-unavailable>
      数据盘点接口不可用。若服务端仍是旧版本，请更新服务端后重试（本页不会自动重启服务）。
    </p>

    <div class="setting-row maint-total">
      <div class="setting-info">
        <b>数据目录合计</b>
        <span class="maint-path" :title="dataDir">{{ dataDir || '（未取到）' }}</span>
      </div>
      <div class="maint-actions">
        <span class="maint-usage">{{ fmtBytes(totalBytes) }}</span>
        <button class="btn sm" :disabled="busy" @click="refresh">{{ busy ? '刷新中…' : '刷新' }}</button>
        <button
          class="btn sm danger" :disabled="busy || sweeping" data-maint-sweep
          :title="`只删超过保留期的文件（日志 ${retention.logDays} 天 / 缓存与正文块 ${retention.cacheDays} 天），不动数据库与凭据`"
          @click="sweep"
        >{{ sweeping ? '清理中…' : '立即清理过期' }}</button>
      </div>
    </div>

    <div v-for="g in groups" :key="g.key" class="setting-row maint-row" :data-maint-group="g.key">
      <div class="setting-info">
        <b>{{ g.label }}</b>
        <span class="maint-usage">
          {{ fmtBytes(g.bytes) }} · {{ g.items }} {{ g.units }}
        </span>
        <span class="maint-note">
          <template v-if="g.retentionDays">超过 {{ g.retentionDays }} 天自动清</template>
          <template v-else-if="g.key === 'db'">清空回收站会自动压缩；也可以点右侧「压缩数据库」手动压</template>
          <template v-else>可在「缓存治理」里按类清理</template>
        </span>
      </div>
      <div v-if="g.key === 'db'" class="maint-actions">
        <button
          class="btn sm" :disabled="busy || vacuuming" data-maint-vacuum
          title="VACUUM：把删行留下的空闲页真正还给磁盘（会短暂独占写锁）"
          @click="vacuumDb"
        >{{ vacuuming ? '压缩中…' : '压缩数据库' }}</button>
      </div>
    </div>

    <p v-if="lastSweep" class="maint-result" data-maint-result>
      上次手动清理：删除 {{ lastSweep.deleted }} 个文件 / {{ fmtBytes(lastSweep.bytes) }}
      （扫描 {{ lastSweep.scanned }} 个；审计 {{ lastSweep.auditFile }}）
    </p>
    <p v-if="lastVacuum" class="maint-result" data-maint-vacuum-result>
      上次压缩数据库：{{ fmtBytes(lastVacuum.beforeBytes) }} → {{ fmtBytes(lastVacuum.afterBytes) }}
      （回收 {{ fmtBytes(lastVacuum.savedBytes) }}；空闲页 {{ lastVacuum.freelistBefore }} → {{ lastVacuum.freelistAfter }}）
    </p>
  </div>
</template>

<script setup lang="ts">
/**
 * 取数与清扫都在 `utils/maintenance.ts`（视图只做展示与点击）。
 * 失败语义：接口不可用 ⇒ 顶部一条说明 + 空表；清扫失败 ⇒ toast，不伪造「已清理」。
 */
import { onMounted, ref } from 'vue';
import { toast } from '../toast';
import {
  fetchMaintenanceData, runDbVacuum, runRetentionSweep,
  type MaintenanceData, type MaintenanceGroup, type SweepResult, type VacuumResult,
} from '../utils/maintenance';

const busy = ref(false);
const sweeping = ref(false);
const vacuuming = ref(false);
const unavailable = ref(false);
const dataDir = ref('');
const groups = ref<MaintenanceGroup[]>([]);
const totalBytes = ref(0);
const retention = ref({ enabled: true, logDays: 7, cacheDays: 90 });
const lastSweep = ref<SweepResult | null>(null);
const lastVacuum = ref<VacuumResult | null>(null);

const MB = 1024 * 1024;

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < MB) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * MB) return `${(n / MB).toFixed(1)} MB`;
  return `${(n / (1024 * MB)).toFixed(2)} GB`;
}

function apply(data: MaintenanceData): void {
  unavailable.value = false;
  dataDir.value = data.dataDir;
  groups.value = data.groups;
  totalBytes.value = data.totalBytes;
  retention.value = data.retention;
}

async function refresh(): Promise<void> {
  busy.value = true;
  try {
    const data = await fetchMaintenanceData();
    if (!data) {
      unavailable.value = true;
      groups.value = [];
      totalBytes.value = 0;
      return;
    }
    apply(data);
  } finally {
    busy.value = false;
  }
}

async function sweep(): Promise<void> {
  sweeping.value = true;
  try {
    const r = await runRetentionSweep();
    if (!r) {
      toast('清理没有跑成：服务端未响应', 'error');
      return;
    }
    lastSweep.value = r;
    toast(r.deleted > 0 ? `已清理 ${r.deleted} 个过期文件 / ${fmtBytes(r.bytes)}` : '没有超过保留期的文件');
    await refresh();
  } finally {
    sweeping.value = false;
  }
}

/** R65：压缩数据库（`VACUUM`）——与「清空回收站后自动压缩」是服务端同一份实现 */
async function vacuumDb(): Promise<void> {
  vacuuming.value = true;
  try {
    const r = await runDbVacuum();
    if (!r) {
      toast('压缩没有跑成：服务端未响应', 'error');
      return;
    }
    lastVacuum.value = r;
    toast(
      r.savedBytes > 0
        ? `数据库已压缩，回收 ${fmtBytes(r.savedBytes)}`
        : '数据库已经很紧凑，没有可回收的空间',
    );
    await refresh();
  } finally {
    vacuuming.value = false;
  }
}

onMounted(() => {
  void refresh();
});</script>

<style scoped>
.maint-total,
.maint-row {
  align-items: center;
}
.maint-path {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--muted);
  word-break: break-all;
}
.maint-usage {
  font-size: 12px;
  color: var(--text-1);
}
.maint-note {
  font-size: 12px;
  color: var(--muted);
}
.maint-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.maint-banner {
  margin: 8px 0;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12.5px;
}
.maint-banner.err {
  background: rgba(255, 84, 112, 0.1);
  border: 1px solid rgba(255, 84, 112, 0.4);
  color: var(--red);
}
.maint-result {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: var(--text-1);
}
</style>
