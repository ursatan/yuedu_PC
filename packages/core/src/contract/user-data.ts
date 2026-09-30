/**
 * 用户数据契约（Phase 1.1）
 *
 * ## 为什么有这个文件
 * 书架 / 目录 / 阅读进度 / 收藏 / 净化规则等**此前全在浏览器 localStorage**（`apps/web/src/stores/reader.ts`），
 * 导致「换设备即丢、PC 与 Web 不互通、WebDAV 同步无从下手」。Phase 1 要把它们搬到服务端，
 * 搬之前必须有**一份唯一的字段定义**，否则前端、服务端、同步包会各自长出一套。
 *
 * ## 字段来源纪律（不可违背）
 * 本文件**每个字段都逐条对照 `F:\legado` 的真实实体源码提取**（Legado 3.26082823），
 * 字段名、类型、默认值一律照抄，并在注释里标注来源文件与行号范围。
 * **禁止**凭印象增删字段、禁止按 grep 行数估算（历史上出过 BookSource 38/33、RssSource 40/45 的错）。
 *
 * ## 消费标记
 * - `[P1]` 本期（Phase 1）就要落库并接 REST
 * - `[P2]` / `[P3]` / `[P4]` / `[P5]` 对应路线图阶段，本期只在契约里占位，**不做实现**
 *
 * 存储分层见 `docs/移植路线图.md` §5.1：结构化 → SQLite；正文/图片 → 文件；源/Cookie/KV → JSON。
 *
 * @see F:\legado\app\src\main\java\io\legado\app\data\entities\Book.kt
 * @see F:\legado\app\src\main\java\io\legado\app\data\entities\BookChapter.kt
 * @see docs\移植路线图.md
 */

/* ------------------------------------------------------------------ *
 * 一、常量（照抄 Legado constant/BookType.kt、BookGroup.kt）
 * ------------------------------------------------------------------ */

/**
 * 书籍类型 —— **位掩码**，一本书可同时属于多个类型。
 * Legado：`BookType`（`constant/BookType.kt:10-77`），查询用 `type & :type > 0`。
 */
export const BookType = {
  /** 4 视频 */
  video: 0b100,
  /** 8 文本 */
  text: 0b1000,
  /** 16 更新失败 */
  updateError: 0b10000,
  /** 32 音频 */
  audio: 0b100000,
  /** 64 图片（漫画） */
  image: 0b1000000,
  /** 128 只提供下载服务的网站 */
  webFile: 0b10000000,
  /** 256 本地 */
  local: 0b100000000,
  /** 512 压缩包解压来源 */
  archive: 0b1000000000,
  /** 1024 未正式加入书架的临时阅读书籍 */
  notShelf: 0b100_0000_0000,
} as const;

/** 所有可从网络书源转换的类型（BookType.kt:64） */
export const BOOK_TYPE_ALL =
  BookType.video | BookType.text | BookType.image | BookType.audio | BookType.webFile;

/** 网络 + 本地（BookType.kt:66） */
export const BOOK_TYPE_ALL_LOCAL = BOOK_TYPE_ALL | BookType.local;

/** 本地书籍的「书源」标志（BookType.kt:71） */
export const LOCAL_TAG = 'loc_book';

/** WebDAV 书籍的 origin 前缀（BookType.kt:76）——`origin` 以它开头表示可从 WebDAV 更新 */
export const WEBDAV_TAG = 'webDav::';

/**
 * 内置分组 ID（照抄 `BookGroup.kt:32-41`）。
 *
 * ⚠️ 注意：这些是**负数常量**，而普通分组 `groupId` 是**正整数**（Entity 默认 `0b1`）。
 * 用法：内置分组用于虚拟视图（全部/本地/音频…），用户自建分组才是真实行。
 */
export const BookGroupId = {
  /** 根分组（父节点） */
  root: -100,
  /** 全部 */
  all: -1,
  /** 本地 */
  local: -2,
  /** 音频 */
  audio: -3,
  /** 网络书籍·未分组 */
  netNone: -4,
  /** 本地书籍·未分组 */
  localNone: -5,
  /** 视频 */
  video: -6,
  /** 更新失败 */
  error: -11,
} as const;

/** 图片样式（`Book.kt:486-489` 的常量，与引擎 `imageStyle` 同源） */
export const ImageStyle = {
  default: 'DEFAULT',
  full: 'FULL',
  text: 'TEXT',
  single: 'SINGLE',
} as const;

/** 简繁转换类型（`BookChapter.kt:131-136` 的 `when(chineseConverterType)`：1→t2s，2→s2t） */
export const ChineseConvertType = {
  /** 不转换 */
  none: 0,
  /** 繁 → 简 */
  t2s: 1,
  /** 简 → 繁 */
  s2t: 2,
} as const;

/* ------------------------------------------------------------------ *
 * 二、书架（对应 Legado `Book`，表 books）        [P1]
 * ------------------------------------------------------------------ */

/**
 * 每本书的阅读设置（对应 `Book.ReadConfig`，`Book.kt:492-514`，**19 个字段**）。
 *
 * 在 Legado 里以 **JSON 字符串**存在 `books.readConfig` 列（TypeConverter `Book.Converters`），
 * 因此它不是一个独立表。
 */
export interface BookReadConfig {
  /** 目录倒序（`Book.kt:494`，默认 false） */
  reverseToc: boolean;
  /** 目录默认展开（`Book.kt:495`，默认 true） */
  tocExpanded: boolean;
  /** 翻页动画（`Book.kt:496`，默认 null = 跟随全局/图片源走 scroll） */
  pageAnim: number | null;
  /** 重新分段（`Book.kt:497`，默认 false） */
  reSegment: boolean;
  /** 图片样式（`Book.kt:498`，默认 null；取值见 {@link ImageStyle}） */
  imageStyle: string | null;
  /** 正文使用净化替换规则（`Book.kt:499`，默认 null = 走全局 `replaceEnableDefault`） */
  useReplaceRule: boolean | null;
  /** 去除标签位掩码（`Book.kt:500`，默认 0；`hTag=2`、`rubyTag=4`） */
  delTag: number;
  /** TTS 引擎（`Book.kt:501`，默认 null） */
  ttsEngine: string | null;
  /** 超长章节分页（`Book.kt:502`，默认 true） */
  splitLongChapter: boolean;
  /** 阅读模拟（`Book.kt:503`，默认 false） */
  readSimulating: boolean;
  /** 阅读模拟起始日期（`Book.kt:504`，默认 null；Legado 用 `java.time.LocalDate` → 存 ISO `YYYY-MM-DD`） */
  startDate: string | null;
  /** 阅读模拟起始章节（`Book.kt:505`，默认 null） */
  startChapter: number | null;
  /** 阅读模拟每日章节数（`Book.kt:506`，默认 3） */
  dailyChapters: number;
  /** 音频片头（`Book.kt:507`，默认 0，秒） */
  openCredits: number;
  /** 音频片尾（`Book.kt:508`，默认 0，秒） */
  closeCredits: number;
  /** 音频播放模式（`Book.kt:509`，默认 0） */
  playMode: number;
  /** 音频播放速度（`Book.kt:510`，默认 1.0） */
  playSpeed: number;
  /** 音频片头片尾走全局（`Book.kt:511`，默认 false） */
  useGlobalAudioSkip: boolean;
  /** 手动选择的替换规则 id（`Book.kt:513`，默认空数组） */
  manualReplaceRuleIds: number[];
}

/**
 * 书架条目（对应 `Book`，`Book.kt:39-130`，**34 个持久化字段**）。
 *
 * ## 身份（很重要）
 * - **主键 = `bookUrl`**（`Book.kt:41-43`）。
 * - ⚠️ 但 `books` 表另有 **`(name, author)` 唯一索引**（`Book.kt:37`），
 *   且 DAO 用 `@Insert(onConflict = REPLACE)`（`BookDao.kt:217`）+ `save()` 里
 *   `if (has(bookUrl)) update else insert`（`Book.kt:467-473`）。
 *   **含义：同名同作者的书在 Legado 里只会存在一条**（后插入的会 REPLACE 掉前者）。
 *   这是与 Web 端现状（按 `sourceId+bookUrl` 允许同名共存）的**真实差异**，
 *   移植时必须显式决策（见文件末尾「待决策」）。
 * - ⚠️ `equals`/`hashCode` 只比较 `bookUrl`（`Book.kt:132-141`）。
 *
 * ## 阅读进度
 * **进度直接存在本行内**（`durChapterIndex/Pos/Time/Title/durVolumeIndex/chapterInVolumeIndex`），
 * 不另建表 —— 这是 Legado 的原始设计，好处是「书架列表 + 进度」一次查询拿到、无一致性风险。
 * 因此本契约不提供独立的 `ReadProgress` 存储表，只提供派生视图 {@link ReadProgress}。
 */
export interface ShelfBook {
  /** 详情页 URL（本地书源存完整文件路径）。**主键**。默认 `""` */
  bookUrl: string;
  /** 目录页 URL（toc = table of contents）。默认 `""` */
  tocUrl: string;
  /**
   * 书源 URL（`bookSourceUrl`）。默认 **`loc_book``（{@link LOCAL_TAG}）**。
   * 与 `originName` 一起决定「这本书来自哪个源」。
   */
  origin: string;
  /** 书源名称；本地书籍为文件名。默认 `""` */
  originName: string;
  /** 书籍名称（书源获取）。默认 `""` */
  name: string;
  /** 作者名称（书源获取）。默认 `""` */
  author: string;
  /** 分类信息（书源获取）。默认 null */
  kind: string | null;
  /** 分类信息（用户修改）。默认 null */
  customTag: string | null;
  /** 封面 URL（书源获取）。默认 null */
  coverUrl: string | null;
  /** 封面 URL（用户修改）。默认 null */
  customCoverUrl: string | null;
  /** 简介（书源获取）。默认 null */
  intro: string | null;
  /** 简介（用户修改）。默认 null */
  customIntro: string | null;
  /** 自定义字符集名称（**仅本地书籍**）。默认 null */
  charset: string | null;
  /**
   * 类型位掩码，见 {@link BookType}。
   * 默认 = `BookType.text`(8)。⚠️ SQL 列默认值是 `"0"`（历史遗留，只在裸 INSERT 时生效）。
   */
  type: number;
  /**
   * 分组位掩码。默认 `0`。
   *
   * ⚠️ `Book.kt:76-78` 的注释写「自定义分组索引号」，但 **DAO 实际按位掩码查询**：
   * `SELECT * FROM books WHERE (\`group\` & :group) > 0`（`BookDao.kt:95,104`）。
   * 也就是说一本书**可以同时属于多个分组**，字段名照抄但语义是 bitmask。
   */
  group: number;
  /** 最新章节标题。默认 null */
  latestChapterTitle: string | null;
  /** 最新章节标题更新时间（毫秒）。默认 = 当前时间 */
  latestChapterTime: number;
  /** 最近一次更新书籍信息的时间（毫秒）。默认 = 当前时间 */
  lastCheckTime: number;
  /** 最近一次发现新章节的数量。默认 0 */
  lastCheckCount: number;
  /** 书籍目录总数。默认 0 */
  totalChapterNum: number;
  /** 当前章节名称。默认 null */
  durChapterTitle: string | null;
  /** 当前章节索引。默认 0 */
  durChapterIndex: number;
  /** 当前卷索引。默认 0 */
  durVolumeIndex: number;
  /** 相对于卷的索引。默认 0 */
  chapterInVolumeIndex: number;
  /** 当前阅读进度（**首行字符索引位置**）。默认 0 */
  durChapterPos: number;
  /** 最近一次阅读时间（毫秒，打开正文时写）。默认 = 当前时间 */
  durChapterTime: number;
  /** 字数。默认 null。⚠️ **是 String 不是 number**（Legado 原样存站点文本，如「12万字」） */
  wordCount: string | null;
  /** 刷新书架时是否更新书籍信息。默认 true */
  canUpdate: boolean;
  /** 手动排序。默认 0 */
  order: number;
  /** 书源排序。默认 0 */
  originOrder: number;
  /** 书籍变量（JSON 字符串，供书源规则检索）。默认 null */
  variable: string | null;
  /** 每本书的阅读设置。默认 null（读时惰性初始化为 {@link emptyBookReadConfig}） */
  readConfig: BookReadConfig | null;
  /** 同步时间（毫秒）。默认 0 */
  syncTime: number;
  /** 保存到本地的网络封面。默认 null。展示优先级：persistedCoverUrl > customCoverUrl > coverUrl */
  persistedCoverUrl: string | null;
  /**
   * ⚠️ **本仓扩展字段（Legado 没有）** —— 存引擎的 `payload`（JSON 字符串，默认 null）。
   *
   * 为什么必须存：`payload` 是引擎「传给下一阶段的最小上下文」（契约 `types.ts:102-107`，
   * 例如书籍详情页 URL、MacCMS 的 `vod_id`），前端**必须原样回传**才能定位同一本书。
   * 它与 `variable` 不同：`variable` 是**给源规则的**命名空间（按书），`payload` 是**引擎私有**的。
   * 而它**无法重建**：不是 URL 的简单派生（影视源是 `vodId`、有的源是整段 JSON），
   * 重建要再发一次 search（慢 + 站点可能已变 + 得恰好命中同一本），章节 payload 更是只在 toc 那一刻存在。
   *
   * 用户 2026-09-25 决策：**在 `ShelfBook` 上加一个显式标注为本仓扩展的字段**（而非借用 `variable`
   * —— 那会撞源脚本命名空间：语料 10 个源在用 `book.getVariable()`；也不放 KV —— 那是"必需数据进缓存表"）。
   */
  payload: string | null;
}

/** `Book.ReadConfig` 的默认值（`Book.get() config` 惰性初始化时用 `ReadConfig(useGlobalAudioSkip = true)`，`Book.kt:198-204`） */
export function emptyBookReadConfig(): BookReadConfig {
  return {
    reverseToc: false,
    tocExpanded: true,
    pageAnim: null,
    reSegment: false,
    imageStyle: null,
    useReplaceRule: null,
    delTag: 0,
    ttsEngine: null,
    splitLongChapter: true,
    readSimulating: false,
    startDate: null,
    startChapter: null,
    dailyChapters: 3,
    openCredits: 0,
    closeCredits: 0,
    playMode: 0,
    playSpeed: 1.0,
    useGlobalAudioSkip: false,
    manualReplaceRuleIds: [],
  };
}

/**
 * 新建 `ShelfBook` 的默认值工厂。
 *
 * ⚠️ **不要用对象字面量手写**，否则默认值会在多处漂移。新增字段时只改这里。
 * 三个时间字段（`latestChapterTime`/`lastCheckTime`/`durChapterTime`）Legado 默认取当前时间，
 * 因此这里用参数注入 `now` 以便测试可确定化。
 */
export function emptyShelfBook(now: number = Date.now()): ShelfBook {
  return {
    bookUrl: '',
    tocUrl: '',
    origin: LOCAL_TAG,
    originName: '',
    name: '',
    author: '',
    kind: null,
    customTag: null,
    coverUrl: null,
    customCoverUrl: null,
    intro: null,
    customIntro: null,
    charset: null,
    type: BookType.text,
    group: 0,
    latestChapterTitle: null,
    latestChapterTime: now,
    lastCheckTime: now,
    lastCheckCount: 0,
    totalChapterNum: 0,
    durChapterTitle: null,
    durChapterIndex: 0,
    durVolumeIndex: 0,
    chapterInVolumeIndex: 0,
    durChapterPos: 0,
    durChapterTime: now,
    wordCount: null,
    canUpdate: true,
    order: 0,
    originOrder: 0,
    variable: null,
    readConfig: null,
    syncTime: 0,
    persistedCoverUrl: null,
    payload: null,
  };
}

/** 封面展示优先级（`Book.getDisplayCover()`，`Book.kt:174-176`） */
export function displayCover(b: Pick<ShelfBook, 'persistedCoverUrl' | 'customCoverUrl' | 'coverUrl'>): string | null {
  if (b.persistedCoverUrl) return b.persistedCoverUrl;
  if (b.customCoverUrl) return b.customCoverUrl;
  return b.coverUrl;
}

/** 简介展示优先级（`Book.getDisplayIntro()`，`Book.kt:185`） */
export function displayIntro(b: Pick<ShelfBook, 'customIntro' | 'intro'>): string | null {
  return b.customIntro && b.customIntro.length > 0 ? b.customIntro : b.intro;
}

/** 未读章节数（`Book.getUnreadChapterNum()`，`Book.kt:172`；简化掉 Legado 的「阅读模拟」分支） */
export function unreadChapterNum(b: Pick<ShelfBook, 'totalChapterNum' | 'durChapterIndex'>): number {
  return Math.max(b.totalChapterNum - b.durChapterIndex - 1, 0);
}

/** 类型判定（`BookType` 位掩码） */
export function isBookType(type: number, flag: number): boolean {
  return (type & flag) > 0;
}

/**
 * 阅读进度的**派生视图**（对应 `BookProgress.kt`）。
 *
 * ⚠️ 这不是一张表 —— Legado 的 `BookProgress` 就是个 `data class`，由 `Book` 组装
 * （`BookProgress.kt:12-19`），用于同步/展示。存储仍在 {@link ShelfBook} 行内。
 */
export interface ReadProgress {
  name: string;
  author: string;
  durChapterIndex: number;
  durChapterPos: number;
  durChapterTime: number;
  durChapterTitle: string | null;
}

/** 从书架条目取进度视图（`BookProgress(book)`） */
export function toReadProgress(b: ShelfBook): ReadProgress {
  return {
    name: b.name,
    author: b.author,
    durChapterIndex: b.durChapterIndex,
    durChapterPos: b.durChapterPos,
    durChapterTime: b.durChapterTime,
    durChapterTitle: b.durChapterTitle,
  };
}

/* ------------------------------------------------------------------ *
 * 三、目录（对应 `BookChapter`，表 chapters）     [P1]
 * ------------------------------------------------------------------ */

/**
 * 章节（目录项）。`BookChapter.kt:42-60`，**17 个字段**。
 *
 * ## 表约束（照抄 `BookChapter.kt:29-41`）
 * - 复合主键 `(url, bookUrl)`
 * - 索引 `bookUrl`（非唯一）+ `(bookUrl, index)`（**唯一**）
 * - 外键 `bookUrl → books.bookUrl` **ON DELETE CASCADE** → **删书自动删目录**
 * - ⚠️ **表内不含正文**（正文是文件，见路线图 §5.1）
 *
 * `equals`/`hashCode` 只比较 `url`（`BookChapter.kt:111-118`）。
 */
export interface ShelfChapter {
  /** 章节地址。主键之一。默认 `""` */
  url: string;
  /** 章节标题。默认 `""` */
  title: string;
  /** 是否是卷名（卷没有正文页，阅读器要跳过）。默认 false */
  isVolume: boolean;
  /** 用来拼接相对 URL 的基准。默认 `""` */
  baseUrl: string;
  /** 书籍地址。主键之一，外键。默认 `""` */
  bookUrl: string;
  /** 章节序号（`(bookUrl, index)` 唯一）。默认 0 */
  index: number;
  /** 是否 VIP。默认 false */
  isVip: boolean;
  /** 是否已购买。默认 false */
  isPay: boolean;
  /** 音频真实 URL。默认 null */
  resourceUrl: string | null;
  /** 更新时间或其他章节附加信息。默认 null */
  tag: string | null;
  /** 本章节字数。默认 null。⚠️ **String** */
  wordCount: string | null;
  /** 章节起始位置（本地书）。默认 null */
  start: number | null;
  /** 章节终止位置（本地书）。默认 null */
  end: number | null;
  /** EPUB 当前章节的 fragmentId。默认 null */
  startFragmentId: string | null;
  /** EPUB 下一章节的 fragmentId。默认 null */
  endFragmentId: string | null;
  /** 章节变量（JSON 字符串）。默认 null */
  variable: string | null;
  /** 标题段评图或视频封面。默认 null */
  imgUrl: string | null;
}

/** `ShelfChapter` 默认值工厂（避免字面量散落） */
export function emptyShelfChapter(bookUrl = '', index = 0): ShelfChapter {
  return {
    url: '',
    title: '',
    isVolume: false,
    baseUrl: '',
    bookUrl,
    index,
    isVip: false,
    isPay: false,
    resourceUrl: null,
    tag: null,
    wordCount: null,
    start: null,
    end: null,
    startFragmentId: null,
    endFragmentId: null,
    variable: null,
    imgUrl: null,
  };
}

/* ------------------------------------------------------------------ *
 * 四、书签（对应 `Bookmark`，表 bookmarks）       [P2]
 * ------------------------------------------------------------------ */

/**
 * 书签。`Bookmark.kt:14-24`，**8 个字段**。
 *
 * ⚠️ 身份是 `(bookName, bookAuthor)` 组合（索引，非唯一）+ `time` 主键 —— 不是 `bookUrl`。
 * 所以书签**不随换源迁移**（Legado 原样如此）。
 */
export interface Bookmark {
  /** 创建时间（毫秒）。**主键**。默认 = 当前时间 */
  time: number;
  /** 书名。默认 `""` */
  bookName: string;
  /** 作者。默认 `""` */
  bookAuthor: string;
  /** 章节索引。默认 0 */
  chapterIndex: number;
  /** 章内位置。默认 0 */
  chapterPos: number;
  /** 章节名。默认 `""` */
  chapterName: string;
  /** 所在段落文本。默认 `""` */
  bookText: string;
  /** 用户备注。默认 `""` */
  content: string;
}

/* ------------------------------------------------------------------ *
 * 五、高亮/笔记（对应 `BookHighlight`，表 highlights）  [P2]
 * ------------------------------------------------------------------ */

/**
 * 高亮（划线）与笔记。`BookHighlight.kt:20-38`，**13 个字段**。
 *
 * 与书签的差别：书签是「点」，高亮是「一段区间」+ 样式 + 笔记，且**带 `bookUrl`/`chapterUrl`**
 * （所以能跟着换源走）。
 */
export interface BookHighlight {
  /** 创建时间（毫秒）。**主键**。默认 = 当前时间 */
  time: number;
  /** 书籍地址。默认 `""` */
  bookUrl: string;
  /** 章节地址。默认 `""` */
  chapterUrl: string;
  /** 书名。默认 `""` */
  bookName: string;
  /** 作者。默认 `""` */
  bookAuthor: string;
  /** 章节索引。默认 0 */
  chapterIndex: number;
  /** 选区起点。默认 0 */
  chapterPos: number;
  /** 选区终点。默认 0 */
  chapterPosEnd: number;
  /**
   * 布局期标题长度，用于把「含标题的偏移」换算成「不含标题的正文偏移」。
   * 默认 `-1`（{@link UNKNOWN_TITLE_LENGTH} = 未知），见 `BookHighlight.bodyStart/bodyEnd`。
   */
  layoutTitleLength: number;
  /** 章节名。默认 `""` */
  chapterName: string;
  /** 选中的正文文本。默认 `""` */
  bookText: string;
  /** 样式（**JSON 字符串**，`HighlightStyle`）。默认 `""` */
  style: string;
  /** 笔记内容。默认 `""` */
  note: string;
}

/** `layoutTitleLength` 的「未知」哨兵值（`BookHighlight.kt:81-83`） */
export const UNKNOWN_TITLE_LENGTH = -1;

/** 把「含标题的布局偏移」换算为「正文偏移」（`BookHighlight.bodyPosition`，`BookHighlight.kt:76-79`） */
export function highlightBodyPos(layoutPos: number, layoutTitleLength: number, currentTitleLength: number): number {
  const len = layoutTitleLength >= 0 ? layoutTitleLength : Math.max(currentTitleLength, 0);
  return Math.max(layoutPos - len, 0);
}

/* ------------------------------------------------------------------ *
 * 六、净化/替换规则（对应 `ReplaceRule`，表 replace_rules）  [P2]
 * ------------------------------------------------------------------ */

/**
 * 净化（替换）规则。`ReplaceRule.kt:26-65`，**14 个字段**。
 *
 * 作用：正文/标题的文本替换，也用于「字体反爬」之外的通用清洗。
 * `pattern` 与 `replacement` 支持 Legado 规则语法（`{{}}`、`{{$.x}}` 等，求值上下文见 `replaceBook`/章节）。
 */
export interface ReplaceRule {
  /** 主键（自增）。默认 = 当前时间（Legado 用时间戳兜底） */
  id: number;
  /** 名称。默认 `""` */
  name: string;
  /** 分组（逗号分隔可多组）。默认 null */
  group: string | null;
  /** 匹配内容（正则或字面量）。默认 `""` */
  pattern: string;
  /** 替换为。默认 `""` */
  replacement: string;
  /** 作用范围（书名/作者等，Legado 用字符串表达）。默认 null */
  scope: string | null;
  /** 作用于标题。默认 false */
  scopeTitle: boolean;
  /** 作用于书源。默认 false */
  scopeSource: boolean;
  /** 作用于正文。默认 **true** */
  scopeContent: boolean;
  /** 排除范围。默认 null */
  excludeScope: string | null;
  /** 是否启用。默认 **true** */
  isEnabled: boolean;
  /** 是否正则。默认 **true** */
  isRegex: boolean;
  /** 超时（毫秒）。默认 **3000**（≤0 时按 3000 处理，`ReplaceRule.getValidTimeoutMillisecond`） */
  timeoutMillisecond: number;
  /** 排序。默认 `Int.MIN_VALUE`（`-2147483648`） */
  order: number;
}

/** 替换规则有效超时（`ReplaceRule.kt:144-149`） */
export function replaceRuleTimeout(rule: Pick<ReplaceRule, 'timeoutMillisecond'>): number {
  return rule.timeoutMillisecond <= 0 ? 3000 : rule.timeoutMillisecond;
}

/** `ReplaceRule.order` 的默认哨兵（`Int.MIN_VALUE`） */
export const REPLACE_RULE_ORDER_DEFAULT = -2147483648;

/* ------------------------------------------------------------------ *
 * 七、分组（对应 `BookGroup`，表 book_groups）     [P1]
 * ------------------------------------------------------------------ */

/**
 * 书架分组。`BookGroup.kt:15-30`，**8 个字段**。
 *
 * `groupName` 决定是否可删除：内置分组（{@link BookGroupId}）的名字由 `getManageName()` 拼装，不可改。
 */
export interface BookGroup {
  /** 分组 ID。**主键**。默认 `0b1`（=1）。内置分组见 {@link BookGroupId} */
  groupId: number;
  /** 分组名。默认 `""` */
  groupName: string;
  /** 封面。默认 null */
  cover: string | null;
  /** 排序。默认 0 */
  order: number;
  /** 是否启用刷新。默认 true */
  enableRefresh: boolean;
  /** 是否显示。默认 true */
  show: boolean;
  /** 书排序方式；`<0` 表示跟随全局 `bookshelfSort`（`getRealBookSort()`）。默认 **-1** */
  bookSort: number;
  /** 只更新已读。默认 false */
  onlyUpdateRead: boolean;
}

/* ------------------------------------------------------------------ *
 * 八、阅读记录/统计（对应 `ReadRecord`，表 readRecord）  [P1]
 * ------------------------------------------------------------------ */

/**
 * 阅读时长记录。`ReadRecord.kt:9-21`，**5 个字段**。
 *
 * 复合主键 `(deviceId, bookName)` —— ⚠️ **按书名聚合，不是 bookUrl**
 * （源码注释：`书名相同的书籍共用一条记录`，`ReadRecord.kt:12-14`）。
 * 这是与 {@link ShelfBook} 身份口径不一致的地方，移植时不要"顺手统一"。
 * 作者列被复用来存多作者集合（`ReadRecordAuthors`，前缀 `\u001Eauthors:`，分隔符 `\u001F`）。
 */
export interface ReadRecord {
  /** 设备 ID。主键之一。默认 `""` */
  deviceId: string;
  /** 书名。主键之一。默认 `""` */
  bookName: string;
  /** 作者（或作者集合的编码串）。默认 `""` */
  author: string;
  /** 累计阅读时长（毫秒）。默认 0 */
  readTime: number;
  /** 最近阅读时间（毫秒）。默认 = 当前时间 */
  lastRead: number;
}

/**
 * 阅读记录的**跨设备聚合视图**（对应 `ReadRecordShow.kt:3-12`）。
 * 由 DAO 聚合而来，不是表。
 */
export interface ReadRecordShow {
  bookName: string;
  readTime: number;
  lastRead: number;
  /** 跨设备聚合后的原始 author 值（旧记录为空串） */
  author: string;
}

/* ------------------------------------------------------------------ *
 * 九、RSS 阅读记录（对应 `RssReadRecord`，表 rssReadRecords）  [P5]
 * ------------------------------------------------------------------ */

/**
 * RSS 文章阅读记录。`RssReadRecord.kt:9-27`，**10 个字段**。
 *
 * ⚠️ **Phase 5 才消费** —— 当前 `packages/` 下没有 rss 引擎，
 * 前端 `discovery/rss` 路由点进去是空页（见 `docs/移植路线图.md`）。此处仅占位，避免将来另起一套命名。
 */
export interface RssReadRecord {
  /** 文章链接。**主键** */
  record: string;
  /** 标题。默认 null */
  title: string | null;
  /** 阅读时间（毫秒）。默认 null */
  readTime: number | null;
  /** 是否已读。默认 true */
  read: boolean;
  /** 源（RSS 源 url）。默认 `""` */
  origin: string;
  /** 分类。默认 `""` */
  sort: string;
  /** 封面图。默认 null */
  image: string | null;
  /** 类型 0 网页 / 1 图片 / 2 视频。默认 0 */
  type: number;
  /** 阅读进度。默认 0 */
  durPos: number;
  /** 发布时间。默认 null */
  pubDate: string | null;
}

/* ------------------------------------------------------------------ *
 * 十、KV 缓存（对应 `Cache`，表 caches）          [P1]
 * ------------------------------------------------------------------ */

/**
 * 带 TTL 的键值缓存。`Cache.kt:8-13`，**3 个字段**。
 *
 * Legado 用它存：源变量、登录头、`infoMap`、段落评论、章节缓存索引等
 * （配合 `AppCacheManager` 的 50MB 内存 LRU，注释里写明是为了防 OOM）。
 * `deadline = 0` 表示**不过期**。
 */
export interface CacheEntry {
  /** 键。**主键**，有唯一索引 */
  key: string;
  /** 值。默认 null */
  value: string | null;
  /** 过期时刻（毫秒）；0 = 永不过期。默认 0 */
  deadline: number;
}

/* ------------------------------------------------------------------ *
 * 十一、全局阅读偏好（应用级，对应 `AppConfig` / `ReadBookConfig` 的全局项）  [P2/P3]
 * ------------------------------------------------------------------ */

/**
 * 全局阅读偏好（**应用级**，与 {@link BookReadConfig} 的「每本书」相对）。
 *
 * ⚠️ 这里**只收录已有源码证据的项**，不预造字段。每项都标注了 Legado 出处与取值语义。
 *
 * ## 与 Legado 的一处**刻意分叉**（2026-09-30，`#145` 落地时记录）
 * Legado 的「阅读样式」（颜色 / 字号 / 行距 …）不是零散偏好，而是**全局的命名主题列表**：
 * `assets/defaultData/readConfig.json` 里 **6 条**（`微信读书` / `预设1`~`预设5`，每条 46 个键，
 * 其余键由 Kotlin 默认值补齐），由 `ReadBookConfig.kt:252` 的 `configs ?: DefaultData.readConfigs` 载入，
 * 每本书再选其中一条（`Book.ReadConfig.config`）。
 * ⇒ 本仓 Web 目前**只取单套样式**（全局一份），**不做命名主题与每本选择** —— 那需要契约里的
 * 「主题列表」实体 + 一套主题编辑 UI，体量另算。
 * 本轮（`#145`）只把**已有 UI 真正需要**的字号/排版项与 `themeMode` 落进本接口；
 * **三套颜色仍在前端 CSS**（白天/夜间/E-Ink），取值照抄上游 `Config()` 的 Kotlin 默认值
 * （`ReadBookConfig.kt:870-885`），出处写在 `apps/web/src/styles/reader-theme.ts` 注释里。
 */
export interface GlobalReaderPrefs {
  /** 主题模式。`AppConfig.themeMode`（`AppConfig.kt:52`）+ `arrays.xml:71` 的 `theme_mode`，
   *  取值 `"0"`=跟随系统 / `"1"`=亮色 / `"2"`=暗色 / `"3"`=E-Ink。默认 `"0"` */
  themeMode: '0' | '1' | '2' | '3';
  /** 简繁转换。`AppConfig.chineseConverterType`（`AppConfig.kt:420`），取值见 {@link ChineseConvertType}。默认 0 */
  chineseConverterType: number;
  /** 书架排序方式索引。`AppConfig.bookshelfSort`（`AppConfig.kt:792`，默认 0）。
   *  ⚠️ Legado 是「排序菜单项下标」，语义与菜单耦合 → 移植时我们**自定义枚举**并在此存储，不复刻下标。 */
  bookshelfSort: number;
  /** 正文默认启用净化（`AppConfig.replaceEnableDefault`，`AppConfig.kt:680`）。默认 true */
  replaceEnableDefault: boolean;
  /** **适配刘海**（把正文扩展到屏幕缺口区域）。`ReadBookConfig.readBodyToLh`
   *  （声明 `ReadBookConfig.kt:370` · 读取 `AppConfig.kt:107-108`），默认 true。
   *  界面文案见 `strings.xml` 的 `read_body_to_lh` = **「扩展到刘海」/「Extend to cutout」**。
   *  唯一消费点：`BaseReadBookActivity.upLayoutInDisplayCutoutMode()`
   *  （`BaseReadBookActivity.kt:288-295`，在 `LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES` 与 `..._NEVER` 间切换）。
   *
   *  ⚠️ **2026-09-30 纠正一处我们自己的错误结论**：本字段此前的注释写的是「**正文行距联动**」——
   *  那是**按字段名猜的，错的**。它与行距毫无关系（行距是 `Config.lineSpacingExtra`）。
   *  ⇒ **Web 上无对应能力**（浏览器里没有「刘海布局模式」这种东西，CSS 的 `env(safe-area-inset-*)`
   *  是另一回事）。保留该字段只为契约完整；**移植时不消费、界面也不要为此造一个开关**
   *  （造了就是「给了个不起作用的设置」）。
   */
  readBodyToLh: boolean;
  /** 自动朗读速度（`ReadBookConfig.autoReadSpeed`，`AppConfig.kt:371`）。默认 10 */
  autoReadSpeed: number;
  /** 音频片头（全局，`AppConfig.audioSkipOpenCredits`，`AppConfig.kt:720`）。默认 0 */
  audioSkipOpenCredits: number;
  /** 音频片尾（全局，`AppConfig.audioSkipCloseCredits`，`AppConfig.kt:724`）。默认 0 */
  audioSkipCloseCredits: number;

  /* ---------------- 排版（`ReadBookConfig.Config`，即 Legado 的「阅读样式」）----------------
   * 字段名 / 默认值 **逐条照抄** `ReadBookConfig.kt:868-917` 的 `Config` 主构造器
   * （下面每项各自标注行号）。单位保持上游语义，映射到 CSS 的方式写在使用处。 */

  /** 正文字号。`ReadBookConfig.kt:891`，Kotlin 默认 **20**（上游注释：文字大小）。
   *  ⚠️ 与 Legado 的其它尺寸一样是 **px 语义**（Android `TextPaint.textSize`）⇒ Web 直接用作 `font-size`。 */
  textSize: number;
  /** 章节标题字号。`ReadBookConfig.kt:897`，Kotlin 默认 **0**。
   *  ⚠️ **`0` 是「不单独设置」的哨兵**（UI 上显示为「跟随正文」）⇒ 消费时必须判 `<= 0` 而不是判 `falsy` 之外的东西。 */
  titleSize: number;
  /** 字重。`ReadBookConfig.kt:890`，Kotlin 默认 **0**（上游注释：0:正常, 1:粗体, 2:细体） */
  textBold: number;
  /** 字间距。`ReadBookConfig.kt:892`，Kotlin 默认 **0.1f**。
   *  ⚠️ 单位是 **em**（Android `TextPaint.letterSpacing`）⇒ CSS 用 `letter-spacing: 0.1em`。 */
  letterSpacing: number;
  /** 行间距**增量**。`ReadBookConfig.kt:893`，Kotlin 默认 **12**（px 语义，加在行高之外）。
   *  ⚠️ 是「额外」不是「总行高」⇒ CSS 用 `line-height: calc(1em + 12px)` 这类写法，别直接当 `line-height` 数值。 */
  lineSpacingExtra: number;
  /** 段间距。`ReadBookConfig.kt:895`，Kotlin 默认 **2**（px） */
  paragraphSpacing: number;
  /** 段落缩进（**直接前置到每段**）。`ReadBookConfig.kt:905`，Kotlin 默认 **`"　　"`**（两个全角空格）。
   *  ⚠️ 是字符串而不是 CSS `text-indent` —— 上游就是这么做的（因为要兼容「无缩进」= 空串）。 */
  paragraphIndent: string;
  /** 正文字体。`ReadBookConfig.kt:888`，Kotlin 默认 **`""`** = 用系统默认字体 */
  textFont: string;
  /** 标题字体。`ReadBookConfig.kt:889`，Kotlin 默认 **`""`**（上游注释：空值**跟随正文字体**） */
  titleFont: string;
}

/** `GlobalReaderPrefs` 默认值（逐项来自上表注释的 Legado 默认值） */
export function emptyGlobalReaderPrefs(): GlobalReaderPrefs {
  return {
    themeMode: '0',
    chineseConverterType: ChineseConvertType.none,
    bookshelfSort: 0,
    replaceEnableDefault: true,
    readBodyToLh: true,
    autoReadSpeed: 10,
    audioSkipOpenCredits: 0,
    audioSkipCloseCredits: 0,
    // ── 排版：逐条抄 `ReadBookConfig.kt` 的 `Config` 主构造器默认值
    textSize: 20, // :891
    titleSize: 0, // :897（0 = 跟随正文）
    textBold: 0, // :890（0 正常）
    letterSpacing: 0.1, // :892
    lineSpacingExtra: 12, // :893
    paragraphSpacing: 2, // :895
    paragraphIndent: '　　', // :905（两个全角空格）
    textFont: '', // :888
    titleFont: '', // :889（空 = 跟随正文）
  };
}

/* ------------------------------------------------------------------ *
 * 十一之二、各实体的默认值工厂（**唯一来源**）
 * ------------------------------------------------------------------ */

/**
 * 为什么要有这些工厂：服务端 REST 端点/前端迁移期会收到**不完整**的对象，
 * 需要在缺字段时补默认值。若在端点里手写字面量，默认值就会分散到多处漂移
 * （本文件已锁字段数，但**默认值漂移**是另一类更隐蔽的 bug）。
 * 因此：**新建对象一律用工厂**，不要在业务代码里手写 `{ time: Date.now(), ... }`。
 */

/** {@link Bookmark} 默认值（`Bookmark.kt:14-24`） */
export function emptyBookmark(now: number = Date.now()): Bookmark {
  return {
    time: now,
    bookName: '',
    bookAuthor: '',
    chapterIndex: 0,
    chapterPos: 0,
    chapterName: '',
    bookText: '',
    content: '',
  };
}

/** {@link BookHighlight} 默认值（`BookHighlight.kt:20-38`；注意 `layoutTitleLength` 是 -1 哨兵） */
export function emptyBookHighlight(now: number = Date.now()): BookHighlight {
  return {
    time: now,
    bookUrl: '',
    chapterUrl: '',
    bookName: '',
    bookAuthor: '',
    chapterIndex: 0,
    chapterPos: 0,
    chapterPosEnd: 0,
    layoutTitleLength: UNKNOWN_TITLE_LENGTH,
    chapterName: '',
    bookText: '',
    style: '',
    note: '',
  };
}

/** {@link ReplaceRule} 默认值（`ReplaceRule.kt:26-65`；`order` 默认 `Int.MIN_VALUE`） */
export function emptyReplaceRule(id: number = Date.now()): ReplaceRule {
  return {
    id,
    name: '',
    group: null,
    pattern: '',
    replacement: '',
    scope: null,
    scopeTitle: false,
    scopeSource: false,
    scopeContent: true,
    excludeScope: null,
    isEnabled: true,
    isRegex: true,
    timeoutMillisecond: 3000,
    order: REPLACE_RULE_ORDER_DEFAULT,
  };
}

/** {@link BookGroup} 默认值（`BookGroup.kt:15-30`；`bookSort = -1` 表示跟随全局） */
export function emptyBookGroup(groupId: number = 1, groupName = ''): BookGroup {
  return {
    groupId,
    groupName,
    cover: null,
    order: 0,
    enableRefresh: true,
    show: true,
    bookSort: -1,
    onlyUpdateRead: false,
  };
}

/** {@link ReadRecord} 默认值（`ReadRecord.kt:9-21`） */
export function emptyReadRecord(deviceId: string, bookName: string, now: number = Date.now()): ReadRecord {
  return { deviceId, bookName, author: '', readTime: 0, lastRead: now };
}

/** {@link CacheEntry} 默认值（`Cache.kt:8-13`；`deadline = 0` 表示永不过期） */
export function emptyCacheEntry(key: string, value: string | null = null, deadline = 0): CacheEntry {
  return { key, value, deadline };
}

/* ------------------------------------------------------------------ *
 * 十二、与现状（localStorage）的映射与待决策
 * ------------------------------------------------------------------ */

/**
 * 现状 → 契约的字段映射（Phase 1.4 迁移时按此执行）。
 *
 * | 现状（`apps/web/src/stores/reader.ts`） | 契约字段 | 说明 |
 * |---|---|---|
 * | `ShelfBook.key`（`itemKey` 产物） | 拆为 `(origin, bookUrl)` | Web 现在把「源 + 内容标识」揉成一个字符串；服务端按 Legado 拆成 `origin`(=sourceId) 与 `bookUrl` |
 * | `ShelfBook.sourceId` | `ShelfBook.origin` | 改名对齐 Legado |
 * | `ShelfBook.payload` | `ShelfBook.variable` / 由 `bookUrl` 重新取详情 | ⚠️ Web 现在把整个 `payload` 塞进 localStorage；服务端应只存 `bookUrl` + 必要的 `variable` |
 * | `ShelfBook.title` | `name` | 改名 |
 * | `ShelfBook.cover` | `coverUrl` | 改名 |
 * | `ShelfBook.kind`（`'book'`/`'video'`） | `BookType` 位掩码（`type`） | Web 的「影视」= `BookType.video`；不要再用字符串 |
 * | `ShelfBook.lastChapter.title` | `durChapterTitle` | |
 * | `ShelfBook.lastChapter.payload` | 目录表（{@link ShelfChapter}） | 由目录重算 |
 * | `ShelfBook.lastIdx` | `durChapterIndex` | ⚠️ `lastIdx` 只是兜底，`durChapterIndex` 才是正解（配合 `durChapterPos`） |
 * | `ShelfBook.updatedAt` | `durChapterTime` | |
 * | `WatchEntry`（`yuedu-watch-history`） | 也是 `ShelfBook`（`type` 含 `video`）+ `durChapterTime` | Web 现在把「书」与「剧」分成两个数组；Legado 只有一个 `books` 表 |
 * | `readerFont`（`yuedu-reader-font`，旧默认 15，区间 12~26） | {@link GlobalReaderPrefs}.`textSize` | ✅ 一对一。⚠️ 上游 `Config.textSize` 默认是 **20** ⇒ **搬迁时「本地已有值优先」**（用户可能已经调过），**不要静默改字号**；只有本地没有时用上游默认 |
 * | `readerTheme`（`yuedu-reader-theme`，`'dark' \| 'sepia'`） | {@link GlobalReaderPrefs}.`themeMode` | ⚠️ **不是一对一**（`#145` 已落地，规则如下）：`'dark'` → `'2'` 暗色；`'sepia'` → `'1'` 亮色。理由：Legado 的 `themeMode` 只有 `跟随系统/亮/暗/墨水屏` **4 档、没有 sepia** ⇒ 不发明第 5 档。**代价**：旧的暖米色（`#f4ecd8`）观感会变成亮色。若日后要做「命名主题」那一期，上游 `预设2`（`bgStr #DDC090` / `textColor #3E3422`）就是这个暖色档，届时可找回 |
 *
 * ## 已决策（2026-09-16 用户拍板，**实现已落地** —— 结论勿再询问）
 *
 * ⚠️ **这一节原本写的是「待决策」，结论一直没有回填，导致 2026-09-25 我又把同样三条拿去问了一遍用户。**
 * 教训：**决策要落在能读到的地方**（契约注释 + 路线图两处都要写），只写一处就会重复询问。
 *
 * | # | 决策 | 实现落点（详见 `docs/移植路线图.md` §1.2「D1/D2/D3 执行结果」） |
 * |---|---|---|
 * | D1 | **保留** `(name, author)` 唯一索引 | `books` 唯一索引 + `upsertBook` 先删「另一本」再 upsert（其目录随级联删除）。**细则**：索引带 `WHERE NOT (name='' AND author='')`，排除双空占位行（Legado 从不插空书，我们可能） |
 * | D2 | **照抄**（按书名聚合，**不搞两个口径**） | `read_records` 主键 `(deviceId, bookName)`；`addReadTime` 累加并合并 `author`；`listReadRecordShows` 跨设备聚合 |
 * | D3 | **位掩码** | `group`/`type` 筛选均为 `(col & ?) > 0`，JSON 实现同构 |
 *
 * ## ⏸ 仍未决策（Phase 1.4 迁移前必须定 —— **只剩这一条**）
 *
 * **`ShelfBook.payload`（引擎 item payload）存哪？** 本契约的 `ShelfBook` 没有对应字段，
 * 而前端必须靠它才能重调引擎（`runAction(sourceId, 'detail', { id: JSON.stringify(payload) })`）。
 * 三个候选的完整对比见 `docs/archive/handover-changelog-20260928.md` §4.8c：
 *   ① 借用 `variable` 字段；② 放 `/api/user/cache`（KV）；③ 在 `ShelfBook` 加一个**显式标注为本仓扩展**的字段。
 *
 * ⚠️ 两条已核实的反对理由：
 *   · ① 会与**源脚本的命名空间**撞车 —— 语料 **10 个源**在用 `book.getVariable()/setVariable()`，
 *     而那个槽是**单独一份字符串**，无法用「再包一层命名空间」隔离（源脚本整体 parse 后取自己的字段）；
 *   · ② 有被 `POST /api/user/cache/sweep` **清掉**的风险 —— 把「必需数据」放「缓存」里是语义错位
 *     （清掉的表现是「书架里的书打不开」），且需要额外一次请求。
 */

export type UserDataMappingDoc = never;
