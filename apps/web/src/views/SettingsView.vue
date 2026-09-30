<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useSourcesStore } from '../stores/sources';
import { useReaderStore } from '../stores/reader';
// `#145`：主题 4 档（取值与文案照抄上游 arrays.xml 的 theme_mode）
import { READER_THEME_MODES as THEME_MODES } from '../styles/reader-theme';
// `#146`：简繁转换三档（对齐契约 ChineseConvertType）
import { CHINESE_CONVERT_OPTIONS } from '../utils/chinese-convert';

const st = useSourcesStore();
const reader = useReaderStore();
const origin = window.location.origin;

const SECTIONS = [
  { id: 'appearance', name: '外观' },
  { id: 'reading', name: '阅读' },
  { id: 'playback', name: '播放' },
  { id: 'network', name: '服务与网络' },
  { id: 'backup', name: '数据备份' },
  { id: 'about', name: '关于' },
];
const section = ref('appearance');
function go(s: string) {
  section.value = s;
}

const serverOk = ref<boolean | null>(null);
async function ping() {
  try {
    const r = await fetch('/api/engines', { signal: AbortSignal.timeout(4000) });
    serverOk.value = r.ok;
  } catch {
    serverOk.value = false;
  }
}
onMounted(async () => {
  void st.loadMeta();
  void ping();
});

function clearWatch() {
  if (!confirm('清空观影历史？')) return;
  reader.watchHistory.length = 0;
  localStorage.removeItem('yuedu-watch-history');
}
function clearShelf() {
  if (!confirm('清空整个书架（含影视收藏）？')) return;
  reader.shelf.length = 0;
  reader.saveShelf();
}
function exportCookies() {
  const a = document.createElement('a');
  a.href = '/api/sources/export?filter=all&kind=legado';
  a.download = '';
  a.click();
}
</script>

<template>
  <div class="settings-layout">
    <!-- 左：分区导航 -->
    <div class="card settings-nav">
      <div
        v-for="s in SECTIONS" :key="s.id"
        class="settings-nav-item" :class="{ on: section === s.id }"
        @click="go(s.id)"
      >{{ s.name }}</div>
    </div>

    <!-- 右：分区内容 -->
    <div class="card settings-content">
      <!-- 外观 -->
      <template v-if="section === 'appearance'">
        <h3>外观</h3>
        <div class="sh-sub">主题与显示</div>
        <div class="setting-row">
          <div class="setting-info"><b>主题</b><span>暗色主题（OmniFlow 设计令牌）</span></div>
          <span class="tag acc">Dark</span>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>侧栏模式</b><span>宽 / 窄两态，侧栏边缘按钮切换，自动记忆</span></div>
          <span class="tag">已记忆</span>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>首页模块</b><span>继续阅读 / 继续观看 / 快捷入口</span></div>
          <span class="tag green">已启用</span>
        </div>
      </template>

      <!-- 阅读 -->
      <template v-else-if="section === 'reading'">
        <h3>阅读</h3>
        <div class="sh-sub">
          阅读器默认参数 —— `#145` 起这些**存在服务端**（`/api/user/prefs`），换设备/换浏览器都能带走；
          字段与默认值逐条对齐 Legado 的 `ReadBookConfig.Config`。
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>正文字号</b><span>阅读浮层内可用 A-/A+ 调节；上游 `Config.textSize` 默认 20</span>
          </div>
          <div class="setting-input">
            <input
              type="number" min="8" max="80" :value="reader.readerFont"
              @change="reader.setFont(Number(($event.target as HTMLInputElement).value))"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>主题</b><span>4 档照抄上游 `theme_mode`（跟随系统 / 亮色 / 暗色 / 墨水屏）</span>
          </div>
          <div class="setting-input">
            <select
              :value="reader.themeMode"
              @change="reader.setThemeMode(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="m in THEME_MODES" :key="m.value" :value="m.value" :title="m.hint">
                {{ m.label }}
              </option>
            </select>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>行间距</b><span>上游 `lineSpacingExtra` 是**行高之外的增量**（px）</span>
          </div>
          <div class="setting-input">
            <input
              type="number" min="0" max="200" :value="reader.prefs.lineSpacingExtra"
              @change="reader.patchPrefs({ lineSpacingExtra: Number(($event.target as HTMLInputElement).value) })"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>段间距</b><span>上游 `paragraphSpacing`（px）</span></div>
          <div class="setting-input">
            <input
              type="number" min="0" max="200" :value="reader.prefs.paragraphSpacing"
              @change="reader.patchPrefs({ paragraphSpacing: Number(($event.target as HTMLInputElement).value) })"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>字间距</b><span>上游 `letterSpacing`，单位 em</span></div>
          <div class="setting-input">
            <input
              type="number" min="-0.2" max="2" step="0.05" :value="reader.prefs.letterSpacing"
              @change="reader.patchPrefs({ letterSpacing: Number(($event.target as HTMLInputElement).value) })"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>首行缩进</b><span>上游 `paragraphIndent` 是**字符串**（默认两个全角空格）</span>
          </div>
          <div class="setting-input">
            <select
              :value="reader.prefs.paragraphIndent"
              @change="reader.patchPrefs({ paragraphIndent: ($event.target as HTMLSelectElement).value })"
            >
              <option value="">无缩进</option>
              <option value="　">1 个全角空格</option>
              <option value="　　">2 个全角空格（默认）</option>
            </select>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>字重</b><span>上游 `textBold`：0 正常 / 1 粗体 / 2 细体</span></div>
          <div class="setting-input">
            <select
              :value="String(reader.prefs.textBold)"
              @change="reader.patchPrefs({ textBold: Number(($event.target as HTMLSelectElement).value) })"
            >
              <option value="0">正常</option>
              <option value="1">粗体</option>
              <option value="2">细体</option>
            </select>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>章节标题字号</b><span>上游 `titleSize`，**0 = 跟随正文**（哨兵值，不是「0 号字」）</span>
          </div>
          <div class="setting-input">
            <input
              type="number" min="0" max="120" :value="reader.prefs.titleSize"
              @change="reader.patchPrefs({ titleSize: Number(($event.target as HTMLInputElement).value) })"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>简繁转换</b>
            <span>
              对齐上游 `chineseConverterType`；只影响**显示**，不改缓存里的原文。切换即时生效（正文 + 目录）
            </span>
          </div>
          <div class="setting-input">
            <select
              :value="String(reader.prefs.chineseConverterType)"
              @change="reader.patchPrefs({ chineseConverterType: Number(($event.target as HTMLSelectElement).value) })"
            >
              <option v-for="o in CHINESE_CONVERT_OPTIONS" :key="o.value" :value="String(o.value)">
                {{ o.label }}
              </option>
            </select>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>续读记忆</b><span>打开书架卡片自动定位到最后阅读章节</span></div>
          <span class="tag green">已启用</span>
        </div>
        <!-- 5-5：正文预缓存窗口（用户要求：默认保持 20 章未读正文缓存） -->
        <div class="setting-row">
          <div class="setting-info">
            <b>预缓存章节数</b>
            <span>
              书架里的书随阅读进度**自动向后缓存**这么多「未读章节」的正文，保持窗口大小（默认 20，0 = 关闭）。
              缓存后可离线/断网阅读；掉出窗口的缓存会被清理（<b>不会</b>动你点「⬇ 缓存」手动缓存的那批）。
            </span>
          </div>
          <div class="setting-input">
            <input
              :value="reader.precacheCount" type="number" min="0" max="200"
              @change="reader.setPrecacheCount(Number(($event.target as HTMLInputElement).value))"
            />
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info">
            <b>当前预缓存</b>
            <span v-if="reader.precacheState.running">后台缓存中 {{ reader.precacheState.done }} / {{ reader.precacheState.total }}</span>
            <span v-else>窗口 {{ reader.precacheCount }} 章 · 空闲</span>
          </div>
          <button class="btn sm" @click="reader.prefetchWindow()">立即维护窗口</button>
        </div>
      </template>

      <!-- 播放 -->
      <template v-else-if="section === 'playback'">
        <h3>播放</h3>
        <div class="sh-sub">影视播放与观影历史</div>
        <div class="setting-row">
          <div class="setting-info"><b>观影历史</b><span>影视详情/选集时自动记录，可在影视页删除单条</span></div>
          <button class="btn sm danger" @click="clearWatch">清空观影历史</button>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>播放内核</b><span>m3u8/mp4 直链（video 标签）；播放页管道待接入 play action</span></div>
          <span class="tag orange">建设中</span>
        </div>
      </template>

      <!-- 服务与网络 -->
      <template v-else-if="section === 'network'">
        <h3>服务与网络</h3>
        <div class="sh-sub">后端服务与请求</div>
        <div class="setting-row">
          <div class="setting-info"><b>服务地址</b><span>桌面端内置服务；浏览器直连时与页面同源</span></div>
          <code class="mono">{{ origin }}</code>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>服务状态</b><span>API 心跳探测</span></div>
          <span class="tag" :class="serverOk ? 'green' : 'red'">{{ serverOk === null ? '检测中…' : serverOk ? '在线' : '离线' }}</span>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>引擎</b><span>已加载引擎及能力</span></div>
          <div style="display: flex; gap: 6px; flex-wrap: wrap">
            <span v-for="e in st.engines" :key="e.kind" class="tag">{{ e.kind }} · {{ e.capabilities.join('/') }}</span>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>Cookie / 登录态</b><span>按源隔离，服务端持久化（data/cookies.json）</span></div>
          <span class="tag">{{ st.sources.length }} 源</span>
        </div>
      </template>

      <!-- 数据备份 -->
      <template v-else-if="section === 'backup'">
        <h3>数据备份</h3>
        <div class="sh-sub">导出 / 清理</div>
        <div class="setting-row">
          <div class="setting-info"><b>源清单导出</b><span>Legado 导入格式 JSON（全部源）</span></div>
          <button class="btn sm" @click="exportCookies">导出</button>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>书架（{{ reader.shelf.length }} 条）</b><span>书籍收藏 + 影视收藏，含续读进度（浏览器本地）</span></div>
          <button class="btn sm danger" @click="clearShelf">清空书架</button>
        </div>
        <div class="setting-row">
          <div class="setting-info"><b>WebDAV 同步</b><span>跨设备同步书架与进度</span></div>
          <span class="tag orange">规划中</span>
        </div>
      </template>

      <!-- 关于 -->
      <template v-else>
        <div class="about-box">
          <div class="about-logo">阅</div>
          <h3 style="margin: 0 0 4px">阅读 YueDu</h3>
          <div style="color: var(--muted); font-size: 12px">插件式解析引擎聚合 · Legado 书源 / MacCMS（苹果CMS）影视 / RSS（规划中）</div>
          <div style="color: var(--faint); font-size: 11px; margin-top: 10px">UI 风格基于 OmniFlow 原型 · {{ st.engines.length }} 引擎 · {{ st.sources.length }} 源</div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.settings-layout { display: grid; grid-template-columns: 200px 1fr; gap: 20px; align-items: start; max-width: 980px; }
.settings-nav { padding: 8px; }
.settings-nav-item {
  padding: 10px 14px; border-radius: 8px; cursor: pointer;
  font-size: 13px; color: var(--text-1); transition: all 0.15s;
}
.settings-nav-item:hover { background: var(--bg-3); }
.settings-nav-item.on { background: rgba(108, 124, 255, 0.15); color: #fff; }
.settings-content { padding: 20px 22px; min-height: 480px; }
.settings-content h3 { font-size: 15px; margin: 0 0 6px; }
.sh-sub { font-size: 11.5px; color: var(--faint); margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
.setting-row {
  display: flex; justify-content: space-between; align-items: center; gap: 20px;
  padding: 13px 0; border-bottom: 1px solid var(--border);
}
.setting-row:last-child { border-bottom: none; }
.setting-info b { font-size: 13px; display: block; }
.setting-info span { font-size: 11px; color: var(--muted); margin-top: 3px; display: block; }
.setting-input input, .setting-input select {
  width: 200px; background: var(--bg-3); border: 1px solid var(--border); border-radius: 8px;
  padding: 7px 12px; color: var(--text); font-size: 12px; outline: none;
}
.setting-input input:focus, .setting-input select:focus { border-color: var(--acc-dim); }
.mono { font-family: var(--mono); font-size: 12px; color: var(--cy); }
.about-box { text-align: center; padding: 30px 20px; }
.about-logo {
  width: 60px; height: 60px; border-radius: 17px; margin: 0 auto 14px;
  background: linear-gradient(135deg, var(--brand), var(--accent));
  display: flex; align-items: center; justify-content: center;
  font-size: 27px; font-weight: 800; color: #fff;
}
@media (max-width: 900px) {
  .settings-layout { grid-template-columns: 1fr; }
}
</style>
