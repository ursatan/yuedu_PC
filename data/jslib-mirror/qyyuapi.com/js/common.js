var tipLog = '※书籍变量填y，增强目录整理重新排序\n※书籍变量填n，禁用当前书籍目录整理' + '\nㅤ\n'; 
var x = '⓪①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚';
function testUrl(url, path) {
    const { java, source, cookie, cache } = this;
    const finalUrl = path ? (url + path) : url;
    var res;
    try {
        res = java.ajaxTestAll([finalUrl], 3000, true);
    } catch(e) {
        res = java.ajaxAll([finalUrl]);
    }
    return res[0];
}
function testUrls(urls, path) {
    const { java, source, cookie, cache } = this;
    const finalUrls = path
        ? urls.map(url => {
            return String(url + path);
        })
        : urls;
    var res;
    try {
        res = java.ajaxTestAll(finalUrls, 3000, true);
    } catch(e) {
        res = java.ajaxAll(finalUrls);
    }
    return res;
}
function put(data) {
    const { java, source, cookie, cache } = this;
    return source.setVariable(JSON.stringify(data, null, '\t'));
}
function put1(data) {
    const { java, source, cookie, cache } = this;
    return source.putLoginHeader(JSON.stringify(data, null, '\t'));
}
function name(e) {
    if (e == undefined) {
        e = 0;
    }
    return x[e] + this.Get('urls')[e];
}
function n(e) {
    var n = '\n';
    for (var m = 1; m < e; m++) {
        n = n + '\n';
    }
    return n;
}
function k(e) {
    var k = ' ';
    for (var q = 1; q < e; q++) {
        k = k + ' ';
    }
    return k;
}
function l(e) {
    var l = '';
    for (var o = 1; o < e; o++) {
        l = l + '';
    }
    return l;
}
function login(e) {
    const { java, source, cookie, cache } = this;
    if (e == undefined) {
        return;
    }
    java.longToast(e);
}
function search_TC() {
    const { java, source, cookie, cache } = this;
    var $$$ = JSON.parse(source.getVariable());
    if (search_TC == undefined) {
        search_TC = true;
    }
    if ($$$.search_TC == true) {
        this.login('【繁体搜索提示】' + n(2) + '已关闭繁体搜索，请重新搜索');
        $$$.search_TC = false;
        this.put($$$);
    } else {
        this.login('【繁体搜索提示】' + n(2) + '已开启繁体搜索，请重新搜索');
        $$$.search_TC = true;
        this.put($$$);
    }
}
function TC_to_SC() {
    const { java, source, cookie, cache } = this;
    var $$$ = JSON.parse(source.getVariable());
    if (TC_to_SC == undefined) {
        TC_to_SC = true;
    }
    if ($$$.TC_to_SC == true) {
        this.login('【简繁转换提示】' + n(2) + '已关闭繁体转换，请刷新书籍');
        $$$.TC_to_SC = false;
        this.put($$$);
    } else {
        this.login('【简繁转换提示】' + n(2) + '已开启繁体转换，请刷新书籍');
        $$$.TC_to_SC = true;
        this.put($$$);
    }
}
function settle() {
    const { java, source, cookie, cache } = this;
    var $$$ = JSON.parse(source.getVariable());
    if (settle == undefined) {
        settle = true;
    }
    if ($$$.settle == true) {
        this.login('【目录整理提示】' + n(2) + '已关闭目录整理，请刷新目录');
        $$$.settle = false;
        this.put($$$);
    } else {
        this.login('【目录整理提示】' + n(2) + '已开启目录整理，请刷新目录');
        $$$.settle = true;
        this.put($$$);
    }
}
function explore(title, url, Grow, Basis, bool) {
    var style = {
        title:title,
        url:url,
        style:{
            layout_flexGrow:Grow,
            layout_flexBasisPercent:Basis,
            layout_wrapBefore: bool
        }
    };
    return style;
}
function baseGet(e) {
    const { java, source, cookie, cache } = this;
    var Variable = String(source.getVariable()).length > 0 ? source.getVariable() : '{}';
    var get = JSON.parse(Variable);
    if (/^url/.test(e) && /UAA/.test(source.getKey())) {
        Variable = cache.get('uaaUrls') ? cache.get('uaaUrls') : '{}';
        get = JSON.parse(Variable);
    }
    return get[e];
}
function Put(data) {
    const { java, source, cookie, cache } = this;
    var Variable = String(source.getVariable()).length > 0 ? source.getVariable() : '{}';
    var get = JSON.parse(Variable);
    data = get['TC_to_SC'] == true ? java.t2s(data) : data;
    return JSON.parse(data);
}
function Map(e) {
    const { java, source, cookie, cache } = this;
    var infomap = source.getLoginInfoMap();
    var map = (infomap !== null && infomap.get(e) && String(infomap.get(e)).length > 0) ? infomap.get(e) : '';
    return String(map);
}
function sleep(milliseconds) {
    var start = Date.now();
    while (Date.now() - start < milliseconds) {
    }
}
function inputStreamToBytes(stream) {
    var out = new Packages.java.io.ByteArrayOutputStream();
    var b;
    while ((b = stream.read()) != -1) {
        out.write(b);
    }
    return out.toByteArray();
}
var CHAPTER_UTILS = (function() {

    // 中文数字字符
    var CN_NUM_CHARS     = '零〇一二三四五六七八九十百千万亿两廿卅卌壹贰叁肆伍陆柒捌玖拾佰仟' +
                           '萬億兩貳參叄陸';

    // 卷类后缀
    var VOLUME_SUFFIXES  = '季卷部册冊';
    // 章类后缀
    var CHAPTER_SUFFIXES = '话話章节節回集段篇期';

    // 罗马数字字符
    var ROMAN_DIGITS     = 'IVXLCDMivxlcdm';

    // 序号标志符号集
    var PREFIX_SYMBOLS   = ['#','※','☆','★','●','○','◆','◇','■','□','▷','▶','➡','⇒','→','～','~'];

    // 数字和标题分隔符
    var SEPARATORS       = '-–—－~～∽.．·•‥・。,，、:：;；_/\\|';
    // 用于识别范围
    var RANGE_SEP_CHARS  = '-–—－~～∽至到';
    // 子编号分隔符
    var COMPACT_SUBNUM_SEP_CHARS = ' -–—－~～∽≈.·:：_/\\#';

    // 标题开头剥离标点
    var LEADING_PUNCTUATION = ' -–—－~～∽≈.．·•…‥・。,，、:：;；!！?？_/\\|#＃@＠&＆*＊%％=＝+＋';
    // 标题纯标点判定
    var ONLY_PUNCTUATION    = ' -–—－~～∽≈.．·•…‥・。,，、:：;；!！?？「」『』【】〔〕（）《》〈〉〖〗〘〙〚〛_/\\|#＃@＠&＆*＊%％=＝+＋';

    // 书名号 / 序号、子序号括号
    var BOOK_TITLE_OPEN     = '《';
    var BOOK_TITLE_CLOSE    = '》';
    // 序号、子序号括号
    var BRACKET_OPEN_CHARS  = '（(【[〔〈「『〖〘〚｛{';
    var BRACKET_CLOSE_CHARS = '）)】]〕〉」』〗〙〛｝}';
    // 仅序号括号
    var BRACKET_EXTRA_OPEN  = '<';
    var BRACKET_EXTRA_CLOSE = '>';

    // 子序号括号集合
    var SUB_BRACKET_OPEN_CHARS  = BRACKET_OPEN_CHARS  + BOOK_TITLE_OPEN;
    var SUB_BRACKET_CLOSE_CHARS = BRACKET_CLOSE_CHARS + BOOK_TITLE_CLOSE;

    // 最后一章末尾忽略括号
    var TRAILING_NOTE_PAIRS = [
        ['〔', '〕']
    ];

    // 标题前删除词
    var TITLE_PREFIX_WORDS    = ['正文', 'VIP章节', '最新章节', 'VIP章節', '最新章節'];
    // 标题后括号内删除关键词
    var BRACKET_KEYWORD_CHARS = '首为求更谢新乐发评卡推票架章卷告免追佬盟第补合感订加字KkWwVv/' +
                                '為謝樂發評補感訂';

    // 英文 → 中文映射
    var ENGLISH_SUFFIX_MAP = {
        'chapter': '章',
        'section': '节',
        'part':    '部分',
        'episode': '话',
        'volume':  '卷',
        'book':    '册',
        'act':     '幕',
        'scene':   '场'
    };

    // 英文前缀别名表
    var ENGLISH_PREFIX_ALIASES = {
        'chapter': ['chapter', 'chap', 'chp', 'ch'],
        'section': ['section', 'sect', 'sec'],
        'part':    ['part', 'pt'],
        'episode': ['episode', 'eps', 'ep'],
        'volume':  ['volume', 'vol'],
        'book':    ['book', 'bk'],
        'act':     ['act'],
        'scene':   ['scene', 'scn', 'sc']
    };

    // 后缀别名归一化
    var SUFFIX_ALIAS_MAP = {
        '回': '话',
        '話': '话',
        '囘': '回',
        '節': '节',
        '冊': '册',
        '巻': '卷'
    };

    // 前锚点词
    var PRE_ANCHOR_WORDS = [
        '序章','楔子','前言','引子','序幕','开篇','卷首',
        '開篇'
    ];

    // 后锚点词
    var POST_ANCHOR_WORDS = [
        '后记','尾声','终章','最终话','最终章','完结感言','卷末','完本感言',
        '後記','尾聲','終章','最終話','最終章','完結感言'
    ];

    // 番外锚点词
    var POST_ANCHOR_ALIAS_WORDS = [
        '番外篇', '外传篇', '外傳篇',
        '特别篇', '特別篇',
        '番外', '外传', '外傳',
        '附录', '附錄', '附刊',
        '幕间', '幕間',
        '插图', '插圖', '插画', '插畫', '贺图',
        '闲话', '閑話',
        '间话', '間話',
        '间章', '間章',
        '特典', '特稿'
    ];

    // 番外类别名归一序列化
    var BONUS_WORD_MAP = {
        '番外篇': '番外',
        '番外':   '番外',
        '外传篇': '外传',
        '外传':   '外传',
        '外傳篇': '外传',
        '外傳':   '外传',
        '特别篇': '特别篇',
        '特別篇': '特别篇',
        '附录':   '附录',
        '附錄':   '附录',
        '附刊':   '附刊'
    };
    var BONUS_ALIAS_WORDS = Object.keys(BONUS_WORD_MAP).sort(function (a, b) {
        return b.length - a.length;
    });

    // 随机锚点
    var RANDOM_ANCHOR_WORDS = [
        '上架感言','新作上线','收费公告',
        '更新规律','打榜','预约','Q&A','问答','公告','活动',
        '通知','开奖','开奖通知',
        '新作上線','收費公告','更新規律','預約','問答','活動','開獎','開獎通知',
        '停更','断更','休刊','迟更','请假',
        '暂停更新','延期更新','更新推迟','推迟更新',
        '恢复更新','恢复更',
        '停更通知','停更公告','停更说明',
        '暂停通知','延期通知',
        '断更通知','断更公告'
    ];
    var RANDOM_ANCHOR_ALL_WORDS = POST_ANCHOR_ALIAS_WORDS.concat(RANDOM_ANCHOR_WORDS);
    var SPECIAL_WORDS = PRE_ANCHOR_WORDS.concat(POST_ANCHOR_WORDS, RANDOM_ANCHOR_ALL_WORDS);

    // 卷前缀别名删除
    var VOLUME_PREFIX_DROP_WORDS  = ['分', '全'];
    // 卷前缀别名忽略
    var VOLUME_ALIAS_PREFIXES     = ['单行', '重制版', '單行', '重製版'];
    // 章前缀别名删除
    var CHAPTER_PREFIX_DROP_WORDS = [];
    // 章前缀别名忽略
    var CHAPTER_ALIAS_PREFIXES    = ['真', '超'];

    // 前缀替换
    var PREFIX_ALIAS_MAP = {
        '原作版': '原版',
        '原作':   '原版'
    };

    // 排除数字后量词
    var EXCLUDED_QUANTIFIERS = [
        '岁','个','天','元','斤','两','只','匹','头','条','件','种','些','点',
        '次','遍','回','趟','下','分钟','小时','日','月','年','周','季度',
        '半','刻','时辰','吨','公斤','克','升','毫升','米','厘米','毫米',
        '公里','里','亩','顷','角','分','毛','块','元',
        '歲','個','兩','隻','頭','條','種','點','分鐘','小時','週',
        '時辰','噸','畝','頃','塊'
    ];

    // 后缀词后置排除表
    var EXCLUDED_WORD_MAP = {
        '章': ['节', '節', '鱼', '魚', '法', '程', '则', '則', '规', '規', '印', '文', '句', '回', '目', '次', '条', '條', '款', '项', '項', '例', '案', '制', '度'],
        '节': ['日', '目', '选', '選', '奏', '约', '約', '水', '流', '气', '氣', '能', '电', '電', '点', '點', '庆', '慶', '礼', '禮', '仪', '儀', '拍', '假', '食', '育', '欲', '哀', '烈', '妇', '婦', '义', '義', '孝', '操', '衣', '缩', '縮', '外', '生', '枝', '省', '俭', '儉'],
        '節': ['日', '目', '选', '選', '奏', '约', '約', '水', '流', '气', '氣', '能', '电', '電', '点', '點', '庆', '慶', '礼', '禮', '仪', '儀', '拍', '假', '食', '育', '欲', '哀', '烈', '妇', '婦', '义', '義', '孝', '操', '衣', '缩', '縮', '外', '生', '枝', '省', '俭', '儉'],
        '回': ['归', '歸', '到', '去', '眸', '顾', '顧', '答', '忆', '憶', '升', '旋', '响', '響', '音', '馈', '饋', '合', '避', '收', '报', '報', '复', '復', '首', '车', '車', '帖', '族', '乡', '鄉', '头', '頭', '声', '聲', '事', '话', '話', '信', '不', '来', '來', '过', '過', '轮', '輪', '巡', '返', '溯', '追', '挽', '召', '撤', '驳', '駁', '想', '味', '荡', '蕩', '肠', '腸'],
        '囘': ['归', '歸', '到', '去', '眸', '顾', '顧', '答', '忆', '憶', '升', '旋', '响', '響', '音', '馈', '饋', '合', '避', '收', '报', '報', '复', '復', '首', '车', '車', '帖', '族', '乡', '鄉', '头', '頭', '声', '聲', '事', '话', '話', '信', '不', '来', '來', '过', '過', '轮', '輪', '巡', '返', '溯', '追', '挽', '召', '撤', '驳', '駁', '想', '味', '荡', '蕩', '肠', '腸'],
        '集': ['合', '市', '群', '中', '团', '團', '装', '裝', '散', '聚', '体', '體', '成', '收', '召', '征', '徵', '募', '云', '雲', '赶', '趕', '逢', '结', '結', '辑', '輯', '选', '選', '全', '文', '诗', '詩', '画', '畫', '影', '歌', '专', '專', '别', '別', '分', '部'],
        '话': ['题', '題', '语', '語', '音', '说', '說', '讲', '講', '谈', '談', '别', '別', '旧', '舊', '茬', '筒', '柄', '对', '對', '童', '神', '笑', '实', '實', '假', '空', '大', '小', '好', '坏', '壞', '丑', '醜', '脏', '臟', '情', '电', '電', '佳', '传', '傳', '回', '答', '问', '問', '插', '会', '會', '土', '官', '普', '通', '白', '黑', '古', '新', '真', '梦', '夢'],
        '話': ['题', '題', '语', '語', '音', '说', '說', '讲', '講', '谈', '談', '别', '別', '旧', '舊', '茬', '筒', '柄', '对', '對', '童', '神', '笑', '实', '實', '假', '空', '大', '小', '好', '坏', '壞', '丑', '醜', '脏', '臟', '情', '电', '電', '佳', '传', '傳', '回', '答', '问', '問', '插', '会', '會', '土', '官', '普', '通', '白', '黑', '古', '新', '真', '梦', '夢'],
        '篇': ['幅', '章', '文', '目', '首', '列', '记', '記', '诗', '詩', '长', '長', '短', '开', '開', '末', '全', '通', '连', '連', '残', '殘', '断', '斷', '续', '續', '外', '内', '內', '上', '下', '前', '后', '後', '正', '副', '总', '總', '分'],
        '期': ['待', '限', '间', '間', '末', '中', '初', '刊', '数', '數', '望', '盼', '为', '為', '日', '假', '学', '學', '星', '周', '暑', '寒', '前', '后', '後', '近', '远', '遠', '定', '工', '刑', '产', '產', '时', '時', '长', '長', '短', '早', '晚', '延', '逾', '满', '滿', '到', '过', '過', '超', '预', '預', '同', '异', '異', '佳', '美', '良', '吉', '喜', '婚', '经', '經'],
        '季': ['节', '節', '度', '风', '風', '雨', '春', '夏', '秋', '冬', '末', '初', '中', '刊', '赛', '賽', '军', '軍', '冠', '亚', '亞', '常', '日', '后', '後', '前', '新', '旧', '舊'],
        '卷': ['轴', '軸', '宗', '起', '入', '缩', '縮', '烟', '煙', '发', '發', '土', '帘', '簾', '尺', '幅', '不', '试', '試', '答', '阅', '閱', '案', '文', '书', '書', '画', '畫', '长', '長', '短', '开', '開', '闭', '閉', '交', '收', '评', '評', '判', '经', '經', '典', '籍', '册', '冊'],
        '段': ['落', '位', '首', '尾', '子', '时', '時', '路', '层', '層', '评', '評', '章', '片', '阶', '階', '地', '波', '频', '頻', '区', '區', '身', '手', '线', '線', '分', '选', '選', '唱', '舞', '工', '管'],
        '部': ['门', '門', '落', '位', '长', '長', '署', '队', '隊', '首', '曲', '编', '編', '会', '會', '屋', '全', '局', '内', '內', '外', '上', '下', '本', '总', '總', '分', '干', '幹'],
        '分': ['类', '類', '别', '別', '享', '析', '离', '離', '散', '开', '開', '裂', '数', '數', '钟', '鐘', '量', '子', '寸', '割', '解', '不', '门', '門', '部', '成', '时', '時', '年', '月', '日', '工', '学', '學', '得', '评', '評', '满', '滿', '高', '低', '加', '减', '減', '乘', '除', '微', '积', '積', '通', '约', '約', '百', '千', '万', '萬', '亿', '億', '零', '整', '负', '負', '正', '反', '对', '對', '错', '錯', '扣', '失', '缘', '緣', '福', '天', '人', '情', '义', '義'],
        '册': ['子', '封', '页', '頁', '籍', '卷', '书', '書', '本', '记', '記', '略', '典', '画', '畫', '相', '纪', '紀', '念', '手', '名', '花', '注', '上', '下', '分', '专', '專', '正', '副', '另'],
        '冊': ['子', '封', '页', '頁', '籍', '卷', '书', '書', '本', '记', '記', '略', '典', '画', '畫', '相', '纪', '紀', '念', '手', '名', '花', '注', '上', '下', '分', '专', '專', '正', '副', '另'],
    };

    // 后缀词前置排除表
    var EXCLUDED_PREFIX_WORD_MAP = {
        '章': ['文','篇','规','規','宪','憲','奏','乐','樂','徽','印','图','圖','公','私','简','簡','盖','蓋','奖','獎','勋','勳','证','證','队','隊','团','團','党','黨','约','約','法'],
        '节': ['季','时','時','春','夏','秋','冬','佳','情','日','目','选','選','奏','约','約','水','流','章','小','大','细','細','环','環','关','關','骨','结','結','音','调','調','拍','礼','禮','仪','儀'],
        '節': ['季','时','時','春','夏','秋','冬','佳','情','日','目','选','選','奏','约','約','水','流','章','小','大','细','細','环','環','关','關','骨','结','結','音','调','調','拍','礼','禮','仪','儀'],
        '回': ['来','來','去','返','巡','轮','輪','迂','低','萦','縈','荡','蕩','溯','追','挽','收','召','撤','驳','駁','答','复','復','归','歸','首'],
        '囘': ['来','來','去','返','巡','轮','輪','迂','低','萦','縈','荡','蕩','溯','追','挽','收','召','撤','驳','駁','答','复','復','归','歸','首'],
        '集': ['收','聚','召','征','徵','募','云','雲','市','赶','趕','逢','结','結','辑','輯','选','選','全','文','诗','詩','画','畫','影','歌','专','專','别','別','分','合','中','团','團','装','裝','散','体','體','成'],
        '话': ['说','說','讲','講','谈','談','对','對','童','神','笑','实','實','假','空','大','小','好','坏','壞','丑','醜','脏','臟','情','电','電','佳','传','傳','回','答','问','問','插','会','會','土','官','普','通','白','黑','旧','舊','古','真','梦','夢'],
        '話': ['说','說','讲','講','谈','談','对','對','童','神','笑','实','實','假','空','大','小','好','坏','壞','丑','醜','脏','臟','情','电','電','佳','传','傳','回','答','问','問','插','会','會','土','官','普','通','白','黑','旧','舊','古','真','梦','夢'],
        '篇': ['文','章','诗','詩','长','長','短','开','開','末','全','通','连','連','残','殘','断','斷','续','續','外','内','內','上','下','前','后','後','正','副','总','總','分'],
        '期': ['为','為','日','假','学','學','星','周','暑','寒','前','后','後','近','远','遠','定','工','刑','产','產','时','時','长','長','短','中','初','末','早','晚','延','逾','限','满','滿','到','过','過','超','预','預','同','异','異','佳','美','良','吉','喜','婚','经','經'],
        '季': ['节','節','度','风','風','雨','春','夏','秋','冬','末','初','中','刊','赛','賽','军','軍','冠','亚','亞','常','日','后','後','前','新','旧','舊'],
        '卷': ['试','試','答','阅','閱','案','文','书','書','画','畫','长','長','短','开','開','闭','閉','交','收','评','評','判','宗','经','經','典','籍','册','冊','轴','軸','起','入','缩','縮','烟','煙','发','發','土','帘','簾','尺','幅'],
        '段': ['落','片','阶','階','地','路','时','時','波','频','頻','区','區','身','手','线','線','分','选','選','唱','舞','工','管'],
        '部': ['全','局','内','內','外','上','下','本','总','總','分','干','幹','门','門','落','位','长','長','署','队','隊','首','曲','编','編','会','會','屋'],
        '分': ['部','成','时','時','年','月','日','工','学','學','得','评','評','满','滿','高','低','加','减','減','乘','除','微','积','積','通','约','約','百','千','万','萬','亿','億','零','整','负','負','正','反','对','對','错','錯','扣','失','缘','緣','福','天','人','情','义','義'],
        '册': ['书','書','画','畫','相','纪','紀','念','手','名','花','注','上','下','分','专','專','正','副','另','子','封','页','頁','籍','卷','本','记','記','略','典'],
        '冊': ['书','書','画','畫','相','纪','紀','念','手','名','花','注','上','下','分','专','專','正','副','另','子','封','页','頁','籍','卷','本','记','記','略','典'],
    };

    // 序号前缀
    var DI_CHAR               = '第';
    // 空标题占位
    var UNTITLED_PLACEHOLDER  = '[无标题]';
    // 默认卷后缀
    var DEFAULT_VOLUME_SUFFIX = '卷';
    // 前锚点的代表词
    var PRE_ANCHOR_PRIMARY    = PRE_ANCHOR_WORDS[0];

    // 合并章节最大编号间隔
    var MERGE_GAP            = 5;
    // 有效卷判定连续章节数
    var VOLUME_MIN_CHAPTERS  = 2;
    // 跳跃章节最大编号间隔
    var UNIFY_MAX_GAP        = 5;

    // 动态后缀判断次数门槛
    var DYN_SUFFIX_MIN_COUNT = 3;
    // 动态后缀最大长度
    var DYN_SUFFIX_MAX_LEN   = 3;

    // 圈号数字
    var SUB_CIRCLED_NUM   = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
    // 圈号字母
    var SUB_CIRCLED_ALPHA = 'ⓐⓑⓒⓓⓔⓕⓖⓗⓘⓙⓚⓛⓜⓝⓞⓟⓠⓡⓢⓣⓤⓥⓦⓧⓨⓩ' +
                            'ⒶⒷⒸⒹⒺⒻⒼⒽⒾⒿⓀⓁⓂⓃⓄⓅⓆⓇⓈⓉⓊⓋⓌⓍⓎⓏ';
    // 罗马数字
    var SUB_ROMAN_UNICODE = 'ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫⅰⅱⅲⅳⅴⅵⅶⅷⅸⅹⅺⅻ';
    // 序字
    var SUB_CN_ORD        = '上中下终末始序前后续終後續';
    // 天干
    var SUB_TIANGAN       = '甲乙丙丁戊己庚辛壬癸';
    // 地支
    var SUB_DIZHI         = '子丑寅卯辰巳午未申酉戌亥';
    // 单个中文数字
    var SUB_CN_NUM_ONE    = '一二三四五六七八九十';

    // 版本词
    var SUB_WORD_ALIASES = '原版|初版|新版|再版|旧版|舊版' +
                           '|重置版|重制版|重置|重制|修订|改|补' +
                           '|重製版|重製|修訂|補';
    // 数字版本后缀字符
    var SUB_VER_SUFFIX_CHARS = '版刊次刷代辑';

    // 序字排序值
    var SUB_CN_ORDER = {
        '始': 0, '序': 0, '前': 0.5, '上': 1, '中': 2, '下': 3, '后': 3.5, '续': 3.8, '终': 4, '末': 4,
        '後': 3.5, '續': 3.8, '終': 4
    };

    // 版本词排序值
    var SUB_WORD_ORDER = {
        '原版':   0.05,
        '初版':   0.10,
        '新版':   0.15,
        '再版':   0.20,
        '旧版':   0.25,
        '舊版':   0.25,
        '重置版': 0.3,
        '重制版': 0.3,
        '重置':   0.3,
        '重制':   0.3,
        '修订':   0.5,
        '改':     0.5,
        '补':     0.6,
        '重製版': 0.3,
        '重製':   0.3,
        '修訂':   0.5,
        '補':     0.6
    };

    // 默认子编号分隔符
    var SUBNUM_SEP        = '-';

    // 章节后缀映射
    var TYPE_SUFFIX_MAP = { 4: '集', 8: '章', 32: '章', 64: '话' };
    var FALLBACK_SUFFIX = '章';

    var CN_NUM_MAP = {
        '零': 0, '〇': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '两': 2,
        '壹': 1, '贰': 2, '叁': 3, '肆': 4, '伍': 5, '陆': 6, '柒': 7, '捌': 8, '玖': 9, '廿': 20, '卅': 30, '卌': 40,
        '兩': 2, '貳': 2, '參': 3, '叄': 3, '陸': 6
    };
    var CN_UNIT_MAP = {
        '十': 10, '百': 100, '千': 1000, '万': 10000, '亿': 100000000,
        '拾': 10, '佰': 100, '仟': 1000,
        '萬': 10000, '億': 100000000
    };
    var ROMAN_MAP = {
        'I': 1, 'V': 5, 'X': 10, 'L': 50, 'C': 100, 'D': 500, 'M': 1000,
        'IV': 4, 'IX': 9, 'XL': 40, 'XC': 90, 'CD': 400, 'CM': 900
    };

    function _escapeRegExp(s) {
        return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function _escapeCharClass(s) {
        return s.replace(/[\\\]\^\-]/g, '\\$&');
    }

    function _charClass(chars) {
        return '[' + _escapeCharClass(chars) + ']';
    }

    function _ciWord(word) {
        var s = '';
        for (var i = 0; i < word.length; i++) {
            var c = word.charAt(i);
            var lo = c.toLowerCase();
            var up = c.toUpperCase();
            if (lo === up) s += c;
            else s += '[' + lo + up + ']';
        }
        return s;
    }

    function _buildEnglishPat(names) {
        var sorted = names.slice().sort(function (a, b) { return b.length - a.length; });
        var parts = [];
        for (var i = 0; i < sorted.length; i++) {
            parts.push(_ciWord(sorted[i]));
        }
        return '(?:' + parts.join('|') + ')\\.?(?![A-Za-z])';
    }

    var ENGLISH_ALIAS_TO_KEY = (function () {
        var result = {};
        for (var key in ENGLISH_PREFIX_ALIASES) {
            if (!ENGLISH_PREFIX_ALIASES.hasOwnProperty(key)) continue;
            result[key] = key;
            var aliases = ENGLISH_PREFIX_ALIASES[key];
            for (var i = 0; i < aliases.length; i++) {
                result[aliases[i].toLowerCase()] = key;
            }
        }
        return result;
    })();

    var DECIMAL_NUM_SRC = '\\d+(?:\\.\\d+)?';

    var ENGLISH_CHAPTER_PAT = _buildEnglishPat(ENGLISH_PREFIX_ALIASES['chapter']);
    var ENGLISH_SECTION_PAT = _buildEnglishPat(ENGLISH_PREFIX_ALIASES['section']);
    var ENGLISH_PART_PAT    = _buildEnglishPat(ENGLISH_PREFIX_ALIASES['part']);
    var ENGLISH_EPISODE_PAT = _buildEnglishPat(ENGLISH_PREFIX_ALIASES['episode']);
    var ENGLISH_VOLUME_PAT  = _buildEnglishPat(ENGLISH_PREFIX_ALIASES['volume']);

    var ENGLISH_RANGE_PAT = (function () {
        var parts = [ENGLISH_VOLUME_PAT];
        for (var k in ENGLISH_SUFFIX_MAP) {
            if (!ENGLISH_SUFFIX_MAP.hasOwnProperty(k)) continue;
            if (k === 'volume') continue;
            var aliases = ENGLISH_PREFIX_ALIASES[k];
            if (aliases) parts.push(_buildEnglishPat(aliases));
            else parts.push(_ciWord(k) + '\\.?(?![A-Za-z])');
        }
        return '(?:' + parts.join('|') + ')';
    })();

    var BRACKET_OPEN_PATTERN  = _charClass(BRACKET_OPEN_CHARS);
    var BRACKET_CLOSE_PATTERN = _charClass(BRACKET_CLOSE_CHARS);
    var LEADING_PUNCT_PATTERN = _charClass(LEADING_PUNCTUATION);
    var ONLY_PUNCT_PATTERN    = _charClass(ONLY_PUNCTUATION);
    var RANGE_SEP_PATTERN     = _charClass(RANGE_SEP_CHARS);

    var CHINESE_DIGIT_PATTERN  = _charClass(CN_NUM_CHARS);
    var CHINESE_NUM_PATTERN    = CHINESE_DIGIT_PATTERN + '+(?:点' + CHINESE_DIGIT_PATTERN + '+)?';

    var CN_NUM_WITH_ASCII_CLASS = '[0-9' + _escapeCharClass(CN_NUM_CHARS) + ']';

    var VOLUME_SUFFIX_PATTERN  = _charClass(VOLUME_SUFFIXES);
    var CHAPTER_SUFFIX_PATTERN = _charClass(CHAPTER_SUFFIXES);

    var NUM_PATTERN            = '(?:' + DECIMAL_NUM_SRC + '|' + CHINESE_NUM_PATTERN + ')';
    var ROMAN_PATTERN          = _charClass(ROMAN_DIGITS) + '+';
    var SEPARATOR_PATTERN      = _charClass(SEPARATORS);
    var COMPACT_SUBNUM_SEP_CLASS = _charClass(COMPACT_SUBNUM_SEP_CHARS);
    var SUFFIXES               = CHAPTER_SUFFIXES + VOLUME_SUFFIXES;
    var SUFFIX_CLASS           = _charClass(SUFFIXES);
    var CHAPTER_AND_EXTRA      = CHAPTER_SUFFIXES;
    var SPECIAL_WORDS_PATTERN  = '(?:' + SPECIAL_WORDS.join('|') + ')';
    var POST_ANCHOR_ALIAS_PATTERN = '(?:' + POST_ANCHOR_ALIAS_WORDS.join('|') + ')';
    var RANDOM_ANCHOR_ALL_PATTERN = '(?:' + RANDOM_ANCHOR_ALL_WORDS.join('|') + ')';

    var TITLE_NON_BODY_PREFIX_RE = new RegExp(
        '^(?:' + POST_ANCHOR_ALIAS_WORDS.slice().sort(function (a, b) {
            return b.length - a.length;
        }).join('|') + ')'
    );

    var LEADING_RANDOM_ANCHOR_RE = new RegExp('^(?:' + RANDOM_ANCHOR_WORDS.join('|') + ')');

    var TRAILING_NOTE_REGEXES = (function () {
        var result = [];
        for (var i = 0; i < TRAILING_NOTE_PAIRS.length; i++) {
            var o = _escapeCharClass(TRAILING_NOTE_PAIRS[i][0]);
            var c = _escapeCharClass(TRAILING_NOTE_PAIRS[i][1]);
            result.push(new RegExp('\\s*[' + o + '][^' + o + c + ']*[' + c + ']\\s*$'));
        }
        return result;
    })();

    var HAS_ANY_NUM_MARKER_RE = new RegExp(
        DI_CHAR + '\\s*(?:' + DECIMAL_NUM_SRC + '|' + CHINESE_NUM_PATTERN + ')\\s*[\\u4e00-\\u9fa5]'
    );

    var CHAPTER_NUM_TEST_RE = new RegExp(
        DI_CHAR + '\\s*(?:\\d+|' + CHINESE_NUM_PATTERN + ')\\s*[' + CHAPTER_SUFFIXES + ']'
    );

    var PREFIX_STRIP_RE = new RegExp(
        '^[\\s\\u3000]*' + _charClass(PREFIX_SYMBOLS.join('')) + '+[\\s\\u3000]*'
    );
    var DI_PREFIX_END_RE        = new RegExp(DI_CHAR + '\\s*$');
    var DI_PREFIX_TEST_RE       = new RegExp('^\\s*' + DI_CHAR);
    var DECIMAL_LEADING_TEST_RE = new RegExp('^\\s*' + DECIMAL_NUM_SRC);
    var SIMPLE_PREFIX_DI_ONLY_RE = new RegExp('^\\s*' + DI_CHAR + '\\s*$');
    var SEP_AFTER_NUM_RE         = new RegExp('^\\s*' + SEPARATOR_PATTERN);
    var DI_TAIL_RE               = new RegExp(DI_CHAR + '\\s*$');
    var HAS_NUM_OR_DI_RE = new RegExp('[0-9' + _escapeCharClass(DI_CHAR + CN_NUM_CHARS) + ']');

    var PREFIX_SRC         = '^(?:' + PREFIX_SYMBOLS.map(_escapeRegExp).join('|') + ')?';
    var SUFFIX_RE          = new RegExp(SUFFIX_CLASS);
    var EXCLUDED_RE        = new RegExp('^(?:' + EXCLUDED_QUANTIFIERS.join('|') + ')');
    var PREFIX_RE          = new RegExp(PREFIX_SRC);
    var PREFIX_CLEAN_RE    = new RegExp('^' + _charClass(PREFIX_SYMBOLS.join('')) + '+');

    var COMPACT_SUBNUM_RE = new RegExp('^(' + DI_CHAR + '?\\s*)(' + DECIMAL_NUM_SRC + ')\\s*(' + COMPACT_SUBNUM_SEP_CLASS + ')\\s*(' + DECIMAL_NUM_SRC + ')\\s*(' + SUFFIX_CLASS + ')(.*)$');

    var COMPACT_LOOKALIKE_RE = new RegExp('\\d+\\s*' + COMPACT_SUBNUM_SEP_CLASS + '\\s*\\d+');

    var BOOK_TITLE_RE          = new RegExp(BOOK_TITLE_OPEN + '.*?' + BOOK_TITLE_CLOSE + '\\s*');
    var TITLE_PREFIX_WORD_RE   = new RegExp('^(?:' + TITLE_PREFIX_WORDS.map(_escapeRegExp).join('|') + ')[\\s_]+');
    var BRACKET_KEYWORD_RE     = new RegExp(
        BRACKET_OPEN_PATTERN + '.*?' + _charClass(BRACKET_KEYWORD_CHARS) + '+.*?' + BRACKET_CLOSE_PATTERN,
        'g'
    );
    var LEADING_PUNCTUATION_RE = new RegExp('^' + LEADING_PUNCT_PATTERN + '+');
    var LEAD_SEP_RE            = LEADING_PUNCTUATION_RE;
    var ONLY_PUNCT_RE          = new RegExp('^' + ONLY_PUNCT_PATTERN + '+$');

    var LEADING_ORDINAL_RE = new RegExp(
        '^\\s*(?:' +
            DI_CHAR + '\\s*' + NUM_PATTERN +
            '|' + NUM_PATTERN + '\\s*[' + CHAPTER_SUFFIXES + VOLUME_SUFFIXES + ']' +
            '|' + _charClass(BRACKET_OPEN_CHARS + BRACKET_EXTRA_OPEN) + '\\s*' + NUM_PATTERN + '\\s*' + _charClass(BRACKET_CLOSE_CHARS + BRACKET_EXTRA_CLOSE) +
        ')'
    );

    var VOLUME_MARKER_RE       = new RegExp('^(' + DI_CHAR + '?\\s*)(' + NUM_PATTERN + ')(\\s*' + VOLUME_SUFFIX_PATTERN + ')');
    var CHAPTER_MARKER_TEST_RE = new RegExp('^' + DI_CHAR + '?\\s*' + NUM_PATTERN + '\\s*' + CHAPTER_SUFFIX_PATTERN);
    var DIGIT_CHAPTER_RE       = new RegExp('^' + DI_CHAR + '?\\d+' + _charClass(CHAPTER_SUFFIXES));
    var CN_CHAPTER_RE          = new RegExp('^' + DI_CHAR + '?' + CHINESE_NUM_PATTERN + _charClass(CHAPTER_SUFFIXES));
    var SPECIAL_TITLE_RE       = new RegExp(SPECIAL_WORDS_PATTERN);
    var POST_ANCHOR_ALIAS_RE   = new RegExp(POST_ANCHOR_ALIAS_PATTERN);
    var RANDOM_ANCHOR_ALL_RE   = new RegExp(RANDOM_ANCHOR_ALL_PATTERN);
    var POST_ANCHOR_WORDS_RE   = new RegExp('(?:' + POST_ANCHOR_WORDS.join('|') + ')');
    var DUP_CHAPTER_RE         = new RegExp('^' + DI_CHAR + '\\s*(' + NUM_PATTERN + ')\\s*(' + SUFFIX_CLASS + ')\\s*(.*)$');
    var DUP_ORDINAL_HEAD_RE    = new RegExp('^' + DI_CHAR + '\\s*(' + NUM_PATTERN + ')\\s*[' + SUFFIXES + ']\\s+');

    var BONUS_NUM_RE = new RegExp('^(' + BONUS_ALIAS_WORDS.join('|') + ')\\s*(' + NUM_PATTERN + ')\\s*(.*)$');

    var RANGE_VALID_RE          = new RegExp('^(?:' + DI_CHAR + '\\s*)?(' + DECIMAL_NUM_SRC + ')\\s*' + RANGE_SEP_PATTERN + '\\s*(' + DECIMAL_NUM_SRC + ')\\s*(' + SUFFIX_CLASS + ')?');
    var RANGE_FORMAT_RE1        = new RegExp(DI_CHAR + '\\s*\\d+\\s*' + RANGE_SEP_PATTERN + '\\s*\\d+\\s*' + SUFFIX_CLASS);
    var RANGE_FORMAT_RE2        = new RegExp('\\d+\\s*' + RANGE_SEP_PATTERN + '\\s*\\d+\\s*' + SUFFIX_CLASS);
    var RANGE_FORMAT_RE3        = new RegExp(ENGLISH_RANGE_PAT + '\\s*\\d+\\s*-\\s*\\d+');
    var RANGE_EXCLUDED_RE1      = new RegExp('\\d+\\s*' + RANGE_SEP_PATTERN + '\\s*\\d+\\s*(' + SUFFIX_CLASS + ')(.*)$');
    var RANGE_EXCLUDED_RE2      = new RegExp(DI_CHAR + '\\s*\\d+\\s*' + RANGE_SEP_PATTERN + '\\s*\\d+\\s*(' + SUFFIX_CLASS + ')(.*)$');
    var GENERAL_RANGE_RE        = new RegExp('^(.*?)(' + DECIMAL_NUM_SRC + ')\\s*' + RANGE_SEP_PATTERN + '\\s*(' + DECIMAL_NUM_SRC + ')\\s*(' + SUFFIX_CLASS + ')(.*)$');
    var PURE_NUM_RANGE_RE       = new RegExp('^(' + DECIMAL_NUM_SRC + ')\\s*' + RANGE_SEP_PATTERN + '\\s*(' + DECIMAL_NUM_SRC + ')$');
    var CHAP_NO_SUFFIX_RANGE_RE = new RegExp('^(' + NUM_PATTERN + ')\\s*' + RANGE_SEP_PATTERN + '\\s*(' + NUM_PATTERN + ')$');

    var EN_RANGE_RE = new RegExp('^(' + ENGLISH_RANGE_PAT + ')\\s*(' + DECIMAL_NUM_SRC + ')\\s*-\\s*(' + DECIMAL_NUM_SRC + ')\\s*$');

    var SUB_CIRCLED_NUM_MAP = {};
    for (var _i = 0; _i < SUB_CIRCLED_NUM.length; _i++) {
        SUB_CIRCLED_NUM_MAP[SUB_CIRCLED_NUM[_i]] = _i + 1;
    }

    var SUB_CIRCLED_ALPHA_MAP = {};
    for (var _i = 0; _i < 26; _i++) {
        SUB_CIRCLED_ALPHA_MAP[SUB_CIRCLED_ALPHA[_i]]      = String.fromCharCode(97 + _i);
        SUB_CIRCLED_ALPHA_MAP[SUB_CIRCLED_ALPHA[26 + _i]] = String.fromCharCode(97 + _i);
    }

    var SUB_ROMAN_UNICODE_MAP = {};
    for (var _i = 0; _i < 12; _i++) {
        SUB_ROMAN_UNICODE_MAP[SUB_ROMAN_UNICODE[_i]]      = _i + 1;
        SUB_ROMAN_UNICODE_MAP[SUB_ROMAN_UNICODE[12 + _i]] = _i + 1;
    }

    var SUB_TIANGAN_MAP = {};
    for (var _i = 0; _i < SUB_TIANGAN.length; _i++) {
        SUB_TIANGAN_MAP[SUB_TIANGAN[_i]] = _i + 1;
    }

    var SUB_DIZHI_MAP = {};
    for (var _i = 0; _i < SUB_DIZHI.length; _i++) {
        SUB_DIZHI_MAP[SUB_DIZHI[_i]] = _i + 1;
    }

    var SUB_CN_NUM_ONE_MAP = {};
    for (var _i = 0; _i < SUB_CN_NUM_ONE.length; _i++) {
        SUB_CN_NUM_ONE_MAP[SUB_CN_NUM_ONE[_i]] = _i + 1;
    }

    var SUB_VER_SUFFIX_CLASS = _charClass(SUB_VER_SUFFIX_CHARS);

    var SUB_VER_NUM_RE = new RegExp('^' + DI_CHAR + '\\s*(' + DECIMAL_NUM_SRC + ')\\s*' + SUB_VER_SUFFIX_CLASS + '$');
    var SUB_VER_CN_RE  = new RegExp('^' + DI_CHAR + '\\s*(' + CHINESE_DIGIT_PATTERN + '+)\\s*' + SUB_VER_SUFFIX_CLASS + '$');

    var SUB_ATOM_SRC =
        '(?:' +
            DI_CHAR + '\\s*(?:' + DECIMAL_NUM_SRC + '|' + CHINESE_NUM_PATTERN + ')\\s*' + SUB_VER_SUFFIX_CLASS +
            '|(?:' + DECIMAL_NUM_SRC + '|' + CHINESE_NUM_PATTERN + ')\\s*' + SUB_VER_SUFFIX_CLASS +
            '|\\d{1,2}(?:\\.\\d+)?' +
            '|[a-zA-Z]' +
            '|' + _charClass(SUB_CIRCLED_NUM) +
            '|' + _charClass(SUB_CIRCLED_ALPHA) +
            '|' + _charClass(SUB_ROMAN_UNICODE) +
            '|' + SUB_WORD_ALIASES +
            '|' + _charClass(SUB_CN_ORD) +
            '|' + _charClass(SUB_TIANGAN) +
            '|' + _charClass(SUB_DIZHI) +
            '|' + _charClass(SUB_CN_NUM_ONE) +
        ')';

    var SUB_OPEN_BRACKETS  = _charClass(SUB_BRACKET_OPEN_CHARS);
    var SUB_CLOSE_BRACKETS = _charClass(SUB_BRACKET_CLOSE_CHARS);

    var SUB_START_REGEXES = [
        new RegExp('^\\s*' + SUB_OPEN_BRACKETS + '\\s*(' + SUB_ATOM_SRC + ')\\s*' + SUB_CLOSE_BRACKETS),
        new RegExp('^\\s*' + COMPACT_SUBNUM_SEP_CLASS + '\\s*(' + SUB_ATOM_SRC + ')(?=\\s|$|' + SUB_OPEN_BRACKETS + ')'),
        new RegExp('^\\s*之\\s*(' + SUB_ATOM_SRC + ')(?=\\s|$)'),
        new RegExp('^\\s+(' + SUB_ATOM_SRC + ')(?=\\s|$|\\d)'),
        new RegExp('^(' + SUB_ATOM_SRC + ')(?=\\s|$)')
    ];

    var SUB_END_REGEXES = [
        new RegExp(SUB_OPEN_BRACKETS + '\\s*(' + SUB_ATOM_SRC + ')\\s*' + SUB_CLOSE_BRACKETS + '\\s*$'),
        new RegExp('\\s+(' + SUB_ATOM_SRC + ')\\s*$')
    ];

    var LEADING_BRACKETED_CHAPTER_RE = new RegExp(
        '^\\s*' + SUB_OPEN_BRACKETS + '\\s*' +
        '(' + DI_CHAR + '\\s*' + NUM_PATTERN + '\\s*' + _charClass(CHAPTER_SUFFIXES) + ')' +
        '\\s*' + SUB_CLOSE_BRACKETS + '\\s*'
    );

    var LEADING_BRACKETED_BARE_NUM_RE = new RegExp(
        '^\\s*' + SUB_OPEN_BRACKETS + '\\s*' +
        '(' + NUM_PATTERN + ')' +
        '\\s*' + SUB_CLOSE_BRACKETS + '\\s*'
    );

    var SUB_LEADING_RE = new RegExp('^(?:[\\d' + CN_NUM_CHARS + ']|' + SUB_ATOM_SRC + ')');

    var VOL_HEAD_PREFIX_RE = new RegExp('^' + DI_CHAR + '\\s*(' + NUM_PATTERN + ')\\s*' + VOLUME_SUFFIX_PATTERN + '\\s+');
    var VOL_HEAD_ONLY_RE   = new RegExp('^' + DI_CHAR + '\\s*(' + NUM_PATTERN + ')\\s*' + VOLUME_SUFFIX_PATTERN + '$');

    var CN_NON_DIGIT_CHARS = (function () {
        var s = '';
        for (var k in CN_NUM_MAP) if (CN_NUM_MAP[k] >= 10) s += k;
        for (var k in CN_UNIT_MAP) s += k;
        return s;
    })();

    var CN_PURE_DIGIT_CHARS = (function () {
        var bad = Object.create(null);
        for (var i = 0; i < CN_NON_DIGIT_CHARS.length; i++) {
            bad[CN_NON_DIGIT_CHARS[i]] = true;
        }
        var s = '';
        for (var i = 0; i < CN_NUM_CHARS.length; i++) {
            var c = CN_NUM_CHARS[i];
            if (!bad[c]) s += c;
        }
        return s;
    })();

    if (CN_PURE_DIGIT_CHARS.length === 0) {
        throw new Error('CN_PURE_DIGIT_CHARS is empty');
    }

    var CN_PURE_DIGIT_RE = new RegExp('^' + _charClass(CN_PURE_DIGIT_CHARS) + '+$');
    var CN_FLOAT_RE = new RegExp(
        '^(' + CHINESE_DIGIT_PATTERN + '+?)点(' + CHINESE_DIGIT_PATTERN + '+)$'
    );

    var HAS_CHAP_OR_VOL_RE = new RegExp(
        DI_CHAR + '?\\s*(' + NUM_PATTERN + ')\\s*' + _charClass(CHAPTER_SUFFIXES + VOLUME_SUFFIXES)
    );

    var VOL_PREFIX_ONLY_RE = new RegExp('^\\s*' + DI_CHAR + '\\s*\\d+\\s*' + VOLUME_SUFFIX_PATTERN);

    var VOL_NUM_RE = new RegExp(
        '^([^\\d]*?)(' + CHAPTER_SUFFIX_PATTERN.replace('话', '') + '|' + VOLUME_SUFFIX_PATTERN +
        ')\\s*(' + NUM_PATTERN + ')(.*)$'
    );
    var VOL_NUM_SUF_RE = new RegExp(
        '^(?!' + DI_CHAR + '\\s*\\d+\\s*' + VOLUME_SUFFIX_PATTERN + ')([^\\d]*?)(\\d+)\\s*(' +
        VOLUME_SUFFIX_PATTERN + ')(.*)$'
    );
    var LEADING_ZERO_DI_RE = new RegExp(DI_CHAR + '(\\s*)0+(\\d)', 'g');
    var SEP_ONLY_TAIL_RE   = new RegExp('^' + SEPARATOR_PATTERN + '+\\s*');
    var SEP_WS_TAIL_RE     = new RegExp('^\\s*' + SEPARATOR_PATTERN + '+\\s*');
    var NUM_SUFFIX_STR_RE  = new RegExp('^(' + DECIMAL_NUM_SRC + ')\\s*(' + SUFFIX_CLASS + ')(.*)$');
    var STD_CHAP_RE        = new RegExp('^(' + DI_CHAR + '\\s*)(' + DECIMAL_NUM_SRC + ')(\\s*' + SUFFIX_CLASS + ')(.*)$');
    var ONLY_SUFFIXES_RE   = new RegExp('^[' + SUFFIXES + ']+$');
    var PURE_NUM_REST_RE   = new RegExp('^(' + DECIMAL_NUM_SRC + ')(\\s*)(.*)$');
    var BARE_NUM_REST_RE   = new RegExp('^(' + DECIMAL_NUM_SRC + ')(?:\\s+(.*))?$');
    var FIRST_NUM_RE       = /^(\d+)/;
    var P_NUM_ONLY_RE      = new RegExp('^(' + DECIMAL_NUM_SRC + ')');
    var ANY_NUM_RE         = new RegExp('(' + DECIMAL_NUM_SRC + ')');

    var CHAPTER_WORD_RE = new RegExp(ENGLISH_CHAPTER_PAT + '\\s*(' + DECIMAL_NUM_SRC + ')');
    var SECTION_WORD_RE = new RegExp(ENGLISH_SECTION_PAT + '\\s*(' + DECIMAL_NUM_SRC + ')');
    var PART_WORD_RE    = new RegExp(ENGLISH_PART_PAT    + '\\s*(' + DECIMAL_NUM_SRC + ')');
    var EPISODE_WORD_RE = new RegExp(ENGLISH_EPISODE_PAT + '\\s*(' + DECIMAL_NUM_SRC + ')');
    var VOLUME_WORD_RE  = new RegExp(ENGLISH_VOLUME_PAT  + '\\s*(' + DECIMAL_NUM_SRC + ')');

    var SH_NUM_ONLY_RE     = new RegExp('^\\s*' + PREFIX_SRC + '\\s*' + DECIMAL_NUM_SRC + '\\s*$');
    var SH_NUM_SPACE_RE    = new RegExp('^\\s*' + PREFIX_SRC + '\\s*' + DECIMAL_NUM_SRC + '\\s+\\S');
    var SH_NUM_SUFFIX_RE   = new RegExp('^\\s*' + PREFIX_SRC + '\\s*' + DECIMAL_NUM_SRC + '\\s*' + SUFFIX_CLASS);
    var SH_CN_ONLY_RE      = new RegExp('^\\s*' + PREFIX_SRC + '\\s*' + CHINESE_NUM_PATTERN + '\\s*$');
    var SH_CN_SPACE_RE     = new RegExp('^\\s*' + CHINESE_NUM_PATTERN + '\\s+\\S');
    var SH_CN_SUFFIX_RE    = new RegExp('^\\s*' + CHINESE_NUM_PATTERN + '\\s*' + SUFFIX_CLASS);
    var SH_DI_CN_SUFFIX_RE = new RegExp('^\\s*' + DI_CHAR + '\\s*' + CHINESE_NUM_PATTERN + '\\s*' + SUFFIX_CLASS);
    var SH_DI_NUM_BEF_RE   = new RegExp('^\\s*' + DI_CHAR + '\\s*' + DECIMAL_NUM_SRC + '(?=[' + SUFFIXES + ']|\\s|$)');
    var SH_ROMAN_ONLY_RE   = new RegExp('^\\s*' + PREFIX_SRC + '\\s*' + ROMAN_PATTERN + '(?:\\.\\d+)?\\s*$');
    var SH_ROMAN_SPACE_RE  = new RegExp('^\\s*' + PREFIX_SRC + '\\s*' + ROMAN_PATTERN + '\\s+\\S');
    var SH_ROMAN_SUFFIX_RE = new RegExp('^\\s*' + PREFIX_SRC + '\\s*' + ROMAN_PATTERN + '\\s*' + SUFFIX_CLASS);
    var SH_NUM_SEP_RE      = new RegExp('^\\s*' + DECIMAL_NUM_SRC + '\\s*' + SEPARATOR_PATTERN + '\\s*\\S');
    var BRACKET_STRIP_O_RE = new RegExp('^' + _charClass(BRACKET_OPEN_CHARS + BRACKET_EXTRA_OPEN) + '\\s*');
    var BRACKET_STRIP_C_RE = new RegExp('\\s*' + _charClass(BRACKET_CLOSE_CHARS + BRACKET_EXTRA_CLOSE) + '$');
    var BRACKET_NUM_RE     = new RegExp('^' + DECIMAL_NUM_SRC + '$');

    var P_NUM_SEP_RE      = new RegExp('^(' + DECIMAL_NUM_SRC + ')\\s*' + SEPARATOR_PATTERN + '\\s*(.+)');
    var P_NUM_SUFFIX_RE   = new RegExp('^(' + DECIMAL_NUM_SRC + ')\\s*(' + SUFFIX_CLASS + ')');
    var P_CN_SUFFIX_RE    = new RegExp('^(' + CHINESE_NUM_PATTERN + ')\\s*(' + SUFFIX_CLASS + ')');
    var P_NUM_SPACE_RE    = new RegExp('^(' + DECIMAL_NUM_SRC + ')\\s+');
    var P_CN_SPACE_RE     = new RegExp('^(' + CHINESE_NUM_PATTERN + ')\\s+');
    var P_CN_ONLY_RE      = new RegExp('^(' + CHINESE_NUM_PATTERN + ')');
    var P_DI_NUM_SUF_RE   = new RegExp(DI_CHAR + '\\s*(' + DECIMAL_NUM_SRC + ')\\s*(' + SUFFIX_CLASS + ')');
    var P_DI_CN_SUF_RE    = new RegExp(DI_CHAR + '\\s*(' + CHINESE_NUM_PATTERN + ')\\s*(' + SUFFIX_CLASS + ')');
    var P_DI_NUM_RE       = new RegExp(DI_CHAR + '\\s*(' + DECIMAL_NUM_SRC + ')(?=\\s|$)');
    var P_DI_CN_RE        = new RegExp(DI_CHAR + '\\s*(' + CHINESE_NUM_PATTERN + ')(?=\\s|$)');
    var P_DI_ROMAN_SUF_RE = new RegExp(DI_CHAR + '\\s*(' + ROMAN_PATTERN + ')\\s*(' + SUFFIX_CLASS + ')');
    var P_ROMAN_SUF_RE    = new RegExp('^(' + ROMAN_PATTERN + ')\\s*(' + SUFFIX_CLASS + ')');
    var P_DI_ROMAN_RE     = new RegExp(DI_CHAR + '\\s*(' + ROMAN_PATTERN + ')(?=\\s|$)');
    var P_ROMAN_SPACE_RE  = new RegExp('^(' + ROMAN_PATTERN + ')\\s+');
    var P_ROMAN_ONLY_RE   = new RegExp('^(' + ROMAN_PATTERN + ')');

    var EXTRA_CHAP_RE = new RegExp(
        '^' + DI_CHAR + '\\s*(?:' + DECIMAL_NUM_SRC + '|' + CHINESE_NUM_PATTERN + ')\\s*(' + SUFFIX_CLASS + ')'
    );

    var CHAP_RANGE_RE  = new RegExp('^(.*?)(' + NUM_PATTERN + ')-(' + NUM_PATTERN + ')([' + CHAPTER_AND_EXTRA + '])(.*)$');
    var CHAP_SINGLE_RE = new RegExp('^(.*?)(' + NUM_PATTERN + ')([' + CHAPTER_AND_EXTRA + '])(.*)$');
    var VOL_SINGLE_RE  = new RegExp('^(.*?)(' + NUM_PATTERN + ')([' + VOLUME_SUFFIXES + '])(.*)$');

    var SORT_RANGE_RE   = new RegExp('^(.*?)(' + NUM_PATTERN + ')\\s*-\\s*(' + NUM_PATTERN + ')([' + SUFFIXES + '])(.*)$');
    var SORT_SINGLE_RE  = new RegExp('^(.*?)(' + NUM_PATTERN + ')([' + SUFFIXES + '])(.*)$');
    var CHAP_SUF_CAP_RE = new RegExp('^\\s*(?:' + DI_CHAR + '\\s*)?(\\d+)\\s*([' + CHAPTER_SUFFIXES + '])');
    var CHAP_SUF_RE     = new RegExp('^\\s*(?:' + DI_CHAR + '\\s*)?(\\d+)\\s*[' + CHAPTER_SUFFIXES + ']');
    var VOL_NUM_ONLY_RE;
    (function () {
        var aliasPrefixPattern = VOLUME_ALIAS_PREFIXES.length > 0
            ? '(?:' + VOLUME_ALIAS_PREFIXES.join('|') + ')?'
            : '';
        VOL_NUM_ONLY_RE = new RegExp('^' + aliasPrefixPattern + DI_CHAR + '?\\s*(' + NUM_PATTERN + ')\\s*' + VOLUME_SUFFIX_PATTERN);
    })();

    var SPACES_RE      = /[\s\u3000]+/g;
    var TRIM_SPACES_RE = /^[\s\u3000]+|[\s\u3000]+$/g;

    var VOL_HEAD_RE = new RegExp(
        '^\\s*' + DI_CHAR + '\\s*(' + NUM_PATTERN + ')\\s*(' + VOLUME_SUFFIX_PATTERN + ')(?:\\s|$)'
    );

    var SUB_VOL_PREFIX_RE = new RegExp(
        '^(\\s*' + DI_CHAR + '\\s*(' + NUM_PATTERN + ')\\s*' + VOLUME_SUFFIX_PATTERN + '\\s+(\\S+)\\s+)(.+?)(\\s*)$'
    );

    var CHAPTER_MARKER_POS_RE = new RegExp(
        DI_CHAR + '\\s*' + CN_NUM_WITH_ASCII_CLASS + '+\\s*' + CHAPTER_SUFFIX_PATTERN
    );
    var CHAPTER_MARKER_ANCHOR_RE = new RegExp(SPECIAL_WORDS_PATTERN);

    var EXCLUDED_FIRST_CHAR_INDEX = (function build() {
        var result = {};
        for (var suffix in EXCLUDED_WORD_MAP) {
            if (!EXCLUDED_WORD_MAP.hasOwnProperty(suffix)) continue;
            var words = EXCLUDED_WORD_MAP[suffix];
            var map = {};
            for (var i = 0; i < words.length; i++) {
                var w = words[i];
                if (!w) continue;
                var fc = w.charAt(0);
                if (!map[fc]) map[fc] = [];
                map[fc].push(w);
            }
            result[suffix] = map;
        }
        return result;
    })();

    var EXCLUDED_PREFIX_SET = (function () {
        var result = {};
        for (var k in EXCLUDED_PREFIX_WORD_MAP) {
            if (!EXCLUDED_PREFIX_WORD_MAP.hasOwnProperty(k)) continue;
            var arr = EXCLUDED_PREFIX_WORD_MAP[k];
            var map = Object.create(null);
            for (var i = 0; i < arr.length; i++) map[arr[i]] = true;
            result[k] = map;
        }
        return result;
    })();

    var _stripReCache = Object.create(null);
    function getStripRe(suffix) {
        var cached = _stripReCache[suffix];
        if (cached) return cached;
        var re = new RegExp('^' + DI_CHAR + '\\s*' + DECIMAL_NUM_SRC + '\\s*' + _charClass(suffix) + '\\s*');
        _stripReCache[suffix] = re;
        return re;
    }

    function stripTrailingNotes(s) {
        if (!s) return s;
        var prev;
        do {
            prev = s;
            for (var i = 0; i < TRAILING_NOTE_REGEXES.length; i++) {
                s = s.replace(TRAILING_NOTE_REGEXES[i], '');
            }
        } while (s !== prev);
        return s;
    }

    function stripLeadingBracketWrapper(s, defaultSuffix) {
        if (!s) return s;

        var m = s.match(LEADING_BRACKETED_CHAPTER_RE);
        if (m) {
            var rest = s.substring(m[0].length);
            return rest ? (m[1] + ' ' + rest) : m[1];
        }

        var m2 = s.match(LEADING_BRACKETED_BARE_NUM_RE);
        if (m2) {
            var rawNum = m2[1];
            var rest2  = s.substring(m2[0].length).trim();
            var sfx    = defaultSuffix || FALLBACK_SUFFIX;
            var numStr = normalizeNumberStr(rawNum) || rawNum;
            return '第' + numStr + sfx + (rest2 ? ' ' + rest2 : '');
        }

        return s;
    }

    function convertEnglishRange(s) {
        var m = s.match(EN_RANGE_RE);
        if (!m) return null;
        var rawKey = m[1].replace(/\.$/, '').toLowerCase();
        var key = ENGLISH_ALIAS_TO_KEY[rawKey] || rawKey;
        var suffix = ENGLISH_SUFFIX_MAP[key];
        if (!suffix) return null;

        var aStr = m[2].replace(/^0+(?=\d)/, '');
        var bStr = m[3].replace(/^0+(?=\d)/, '');

        if (parseFloat(bStr) > parseFloat(aStr)) {
            return DI_CHAR + aStr + '-' + bStr + suffix;
        }
        return DI_CHAR + aStr + suffix + '-' + bStr;
    }

    function getDefaultSuffix(bookType) {
        if (bookType !== undefined && bookType !== null && TYPE_SUFFIX_MAP[bookType] !== undefined) {
            return TYPE_SUFFIX_MAP[bookType];
        }
        return FALLBACK_SUFFIX;
    }

    var _suffixNormCache = Object.create(null);
    function normalizeSuffix(s) {
        if (!s) return s;
        var cached = _suffixNormCache[s];
        if (cached !== undefined) return cached;
        var seen = {};
        var cur = s;
        while (SUFFIX_ALIAS_MAP[cur] !== undefined && !seen[cur]) {
            seen[cur] = true;
            cur = SUFFIX_ALIAS_MAP[cur];
        }
        _suffixNormCache[s] = cur;
        return cur;
    }

    function getExcludedWords(suffixChar) {
        return EXCLUDED_WORD_MAP[suffixChar] || [];
    }

    function startsWithExcludedWord(remainingStr, suffixChar) {
        if (!remainingStr) return false;
        var map = EXCLUDED_FIRST_CHAR_INDEX[suffixChar];
        if (!map) return false;
        var candidates = map[remainingStr.charAt(0)];
        if (!candidates) return false;
        for (var i = 0; i < candidates.length; i++) {
            if (remainingStr.indexOf(candidates[i]) === 0) return true;
        }
        return false;
    }

    function isExcludedPrefixWord(prefix, suffix) {
        if (!prefix || !suffix) return false;
        var map = EXCLUDED_PREFIX_SET[suffix];
        if (!map) return false;
        return map[prefix.charAt(prefix.length - 1)] === true;
    }

    function chineseToInteger(chStr) {
        if (!chStr) return null;
        if (CN_PURE_DIGIT_RE.test(chStr)) {
            var val = 0;
            for (var i = 0; i < chStr.length; i++) val = val * 10 + (CN_NUM_MAP[chStr[i]] || 0);
            return val;
        }
        var num = 0, temp = 0;
        for (var i = 0; i < chStr.length; i++) {
            var ch = chStr[i];
            if (CN_NUM_MAP[ch] !== undefined) temp = CN_NUM_MAP[ch];
            else if (CN_UNIT_MAP[ch]) {
                if (temp === 0) {
                    if (ch === '十' || ch === '拾') {
                        temp = 1;
                    } else {
                        return null;
                    }
                }
                num += temp * CN_UNIT_MAP[ch];
                temp = 0;
            } else return null;
        }
        num += temp;
        return num;
    }

    function chineseToNumber(chStr) {
        if (!chStr) return null;
        var dotMatch = chStr.match(CN_FLOAT_RE);
        if (dotMatch) {
            var intPart = chineseToInteger(dotMatch[1]);
            var decPart = chineseToInteger(dotMatch[2]);
            if (intPart !== null && decPart !== null) {
                return intPart + decPart / Math.pow(10, dotMatch[2].length);
            }
        }
        return chineseToInteger(chStr);
    }

    function normalizeNumberStr(raw) {
        if (/^\d/.test(raw)) {
            var t = raw.replace(/^0+/, '');
            return t === '' ? '0' : t;
        }
        var n = chineseToNumber(raw);
        return (n !== null && !isNaN(n)) ? String(n) : null;
    }

    function parseNumStr(raw) {
        if (!raw) return null;
        if (/^\d/.test(raw)) return parseFloat(raw);
        var n = chineseToNumber(raw);
        return (n !== null && !isNaN(n)) ? n : null;
    }

    function romanToNumber(roman) {
        if (!roman) return null;
        var romanUpper = roman.toUpperCase();
        var num = 0;
        for (var i = 0; i < romanUpper.length; i++) {
            var two = romanUpper.substr(i, 2);
            if (ROMAN_MAP[two]) { num += ROMAN_MAP[two]; i++; }
            else {
                if (ROMAN_MAP[romanUpper[i]] === undefined) return null;
                num += ROMAN_MAP[romanUpper[i]];
            }
        }
        return num;
    }

    function parseSubNumber(rest) {
        if (!rest) return null;
        var s = rest, m;

        for (var i = 0; i < SUB_START_REGEXES.length; i++) {
            m = s.match(SUB_START_REGEXES[i]);
            if (m) {
                return { sub: m[1], restAfter: s.substring(m[0].length).trim(), pos: 'start' };
            }
        }
        for (var i = 0; i < SUB_END_REGEXES.length; i++) {
            m = s.match(SUB_END_REGEXES[i]);
            if (m) {
                return { sub: m[1], restAfter: s.substring(0, m.index).trim(), pos: 'end' };
            }
        }
        return null;
    }

    var SUB_VER_SUFFIX_RE = new RegExp('[' + _escapeCharClass(SUB_VER_SUFFIX_CHARS) + ']$');

    function subOrderOf(sub) {
        if (!sub) return 0.001;

        var vnum = sub.match(SUB_VER_NUM_RE);
        if (vnum) {
            var vn = parseFloat(vnum[1]);
            if (!isNaN(vn)) return vn / 100;
        }
        var vcn = sub.match(SUB_VER_CN_RE);
        if (vcn) {
            var vc = chineseToNumber(vcn[1]);
            if (vc !== null) return vc / 100;
        }

        if (/^\d/.test(sub)) {
            var n = parseFloat(sub);
            return isNaN(n) ? 0.001 : n / 100;
        }
        if (/^[a-zA-Z]$/.test(sub)) {
            return (sub.toLowerCase().charCodeAt(0) - 96) / 100;
        }
        if (SUB_CIRCLED_NUM_MAP[sub] !== undefined) {
            return SUB_CIRCLED_NUM_MAP[sub] / 100;
        }
        if (SUB_CIRCLED_ALPHA_MAP[sub] !== undefined) {
            var ch = SUB_CIRCLED_ALPHA_MAP[sub];
            return (ch.charCodeAt(0) - 96) / 100;
        }
        if (SUB_ROMAN_UNICODE_MAP[sub] !== undefined) {
            return SUB_ROMAN_UNICODE_MAP[sub] / 100;
        }
        if (SUB_CN_ORDER[sub] !== undefined) {
            return SUB_CN_ORDER[sub] / 10;
        }
        if (SUB_TIANGAN_MAP[sub] !== undefined) {
            return SUB_TIANGAN_MAP[sub] / 100;
        }
        if (SUB_DIZHI_MAP[sub] !== undefined) {
            return SUB_DIZHI_MAP[sub] / 100;
        }
        if (SUB_CN_NUM_ONE_MAP[sub] !== undefined) {
            return SUB_CN_NUM_ONE_MAP[sub] / 100;
        }
        if (SUB_WORD_ORDER[sub] !== undefined) {
            return SUB_WORD_ORDER[sub];
        }
        return 0.001;
    }

    function normalizeSubNumberTitle(mainNumStr, suffixStr, sub, restAfter, pos) {
        var mainPart = DI_CHAR + mainNumStr + suffixStr;

        if (pos === 'end') {
            var tail = '（' + sub + '）';
            return mainPart + (restAfter ? ' ' + restAfter : '') + tail;
        }

        var subStr;
        if (/^\d+$/.test(sub) || SUB_CN_ORDER[sub] !== undefined) {
            subStr = '-' + sub;
        } else if (SUB_WORD_ORDER[sub] !== undefined) {
            subStr = ' ' + sub;
        } else if (SUB_VER_SUFFIX_RE.test(sub)) {
            subStr = ' ' + sub;
        } else {
            subStr = sub;
        }
        return mainPart + subStr + (restAfter ? ' ' + restAfter : '');
    }

    var _specialTitleCache = Object.create(null);
    function isSpecialTitle(s) {
        if (!s) return false;
        var cached = _specialTitleCache[s];
        if (cached !== undefined) return cached;

        var result = false;
        if (LEADING_ORDINAL_RE.test(s)) {
            result = false;
        } else {
            var t = s.replace(SPACES_RE, '');
            var leading = t.replace(PREFIX_CLEAN_RE, '');
            if (LEADING_RANDOM_ANCHOR_RE.test(leading)) {
                result = true;
            } else if (DIGIT_CHAPTER_RE.test(t)) {
                result = false;
            } else if (CN_CHAPTER_RE.test(t)) {
                result = false;
            } else if (HAS_ANY_NUM_MARKER_RE.test(t)) {
                result = false;
            } else if (HAS_CHAP_OR_VOL_RE.test(t)) {
                result = false;
            } else {
                result = SPECIAL_TITLE_RE.test(t);
            }
        }
        _specialTitleCache[s] = result;
        return result;
    }

    function isPreAnchorSpecial(s) {
        if (!s) return false;
        if (CHAPTER_NUM_TEST_RE.test(s)) return false;
        var t = s.replace(SPACES_RE, '');
        for (var i = 0; i < PRE_ANCHOR_WORDS.length; i++) {
            if (t.indexOf(PRE_ANCHOR_WORDS[i]) !== -1) return true;
        }
        return false;
    }

    function isPostAnchorSpecial(s) {
        if (!s) return false;
        if (CHAPTER_NUM_TEST_RE.test(s)) return false;
        var t = s.replace(SPACES_RE, '');
        for (var i = 0; i < POST_ANCHOR_WORDS.length; i++) {
            if (t.indexOf(POST_ANCHOR_WORDS[i]) !== -1) return true;
        }
        return false;
    }

    function parseVolumeMarker(s) {
        if (!s) return null;
        var m = s.match(VOLUME_MARKER_RE);
        if (!m) return null;
        var numStr = normalizeNumberStr(m[2]);
        if (numStr === null) return null;
        var restPart  = s.substring(m[0].length);
        var sepMatch  = restPart.match(/^[\s\u3000]+/);
        var sep       = sepMatch ? sepMatch[0] : '';
        var trimmedRest = restPart.substring(sep.length);
        var hasChapter = !!trimmedRest && CHAPTER_MARKER_TEST_RE.test(trimmedRest);
        return { normalizedPrefix: m[1] + numStr + m[3], sep: sep, trimmedRest: trimmedRest, hasChapter: hasChapter };
    }

    var _volumeMarkerCache = Object.create(null);
    function isVolumeMarker(s) {
        if (!s) return false;
        var cached = _volumeMarkerCache[s];
        if (cached !== undefined) return cached;
        var vp = parseVolumeMarker(s);
        var result = vp && !vp.hasChapter;
        _volumeMarkerCache[s] = result;
        return result;
    }

    var _volumePrefixCache = Object.create(null);
    function isVolumePrefix(s) {
        if (!s) return false;
        var cached = _volumePrefixCache[s];
        if (cached !== undefined) return cached;
        var result = false;
        if (!isSpecialTitle(s)) result = VOL_PREFIX_ONLY_RE.test(s);
        _volumePrefixCache[s] = result;
        return result;
    }

    function isVolumeItem(item) {
        if (!item) return false;
        var v = item.vol;
        if (v === undefined || v === null) return false;
        if (v === false || v === 0 || v === '') return false;
        if (v === '0' || v === 'false') return false;
        return true;
    }

    function isValidRange(s) {
        var match = s.match(RANGE_VALID_RE);
        if (!match) return false;
        return parseFloat(match[2]) > parseFloat(match[1]);
    }

    function isRangeFormat(s) {
        if (RANGE_FORMAT_RE1.test(s)) return true;
        if (RANGE_FORMAT_RE2.test(s)) return true;
        if (RANGE_FORMAT_RE3.test(s)) return true;
        return false;
    }

    function isExcludedRange(s) {
        var m1 = s.match(RANGE_EXCLUDED_RE1);
        if (m1 && startsWithExcludedWord(m1[2], m1[1])) return true;
        var m2 = s.match(RANGE_EXCLUDED_RE2);
        if (m2 && startsWithExcludedWord(m2[2], m2[1])) return true;
        return false;
    }

    function isSimplePrefix(prefix) {
        if (!prefix) return true;
        if (SIMPLE_PREFIX_DI_ONLY_RE.test(prefix)) return true;
        if (PREFIX_CLEAN_RE.test(prefix)) return true;
        return false;
    }

    function applyPrefixAliasMap(p) {
        if (!p) return p;
        var remaining = p;
        for (var mk in PREFIX_ALIAS_MAP) {
            if (PREFIX_ALIAS_MAP.hasOwnProperty(mk)) {
                if (remaining === mk) { remaining = PREFIX_ALIAS_MAP[mk]; break; }
                if (remaining.indexOf(mk) === 0) { remaining = PREFIX_ALIAS_MAP[mk] + remaining.substring(mk.length); break; }
                if (remaining.endsWith(mk)) { remaining = remaining.substring(0, remaining.length - mk.length) + PREFIX_ALIAS_MAP[mk]; break; }
            }
        }
        return remaining;
    }

    function stripByPrefixList(p, list) {
        var remaining = p;
        var changed = true;
        while (changed) {
            changed = false;
            for (var i = 0; i < list.length; i++) {
                var ap = list[i];
                if (remaining === ap) { remaining = ''; changed = true; break; }
                if (remaining.indexOf(ap) === 0) { remaining = remaining.substring(ap.length); changed = true; break; }
                if (remaining.endsWith(ap)) { remaining = remaining.substring(0, remaining.length - ap.length); changed = true; break; }
            }
        }
        return remaining;
    }

    var _volPrefixNormCache = Object.create(null);
    function normalizeVolumePrefix(p) {
        if (!p) return DI_CHAR;
        var cached = _volPrefixNormCache[p];
        if (cached !== undefined) return cached;
        var remaining = stripByPrefixList(applyPrefixAliasMap(p), VOLUME_ALIAS_PREFIXES);
        var result = remaining || DI_CHAR;
        _volPrefixNormCache[p] = result;
        return result;
    }

    var _chapPrefixNormCache = Object.create(null);
    function normalizeChapterPrefix(p) {
        if (!p) return DI_CHAR;
        var cached = _chapPrefixNormCache[p];
        if (cached !== undefined) return cached;
        var remaining = stripByPrefixList(applyPrefixAliasMap(p), CHAPTER_ALIAS_PREFIXES);
        var result = remaining || DI_CHAR;
        _chapPrefixNormCache[p] = result;
        return result;
    }

    function mapPrefixAlias(p) {
        if (!p) return p;
        return applyPrefixAliasMap(p);
    }

    function isBonusNormPrefix(np) {
        if (!np) return false;
        for (var i = 0; i < POST_ANCHOR_ALIAS_WORDS.length; i++) {
            if (np.indexOf(POST_ANCHOR_ALIAS_WORDS[i]) !== -1) return true;
        }
        return false;
    }

    function stripDuplicateVolHead(prefix, volNum) {
        if (!prefix || volNum === null || volNum === undefined) return prefix;
        var m = prefix.match(VOL_HEAD_PREFIX_RE);
        if (!m) return prefix;
        var n = parseNumStr(m[1]);
        if (n === null || n !== volNum) return prefix;
        return prefix.substring(m[0].length).trim();
    }

    function stripDuplicateOrdinalHead(prefix, volNum) {
        if (!prefix || volNum === null || volNum === undefined) return prefix;
        var m = prefix.match(DUP_ORDINAL_HEAD_RE);
        if (!m) return prefix;
        var n = parseNumStr(m[1]);
        if (n === null || n !== volNum) return prefix;
        return prefix.substring(m[0].length).trim();
    }

    function isDuplicateVolHeadOnly(token, volNum) {
        if (!token || volNum === null || volNum === undefined) return false;
        var m = token.match(VOL_HEAD_ONLY_RE);
        if (!m) return false;
        var n = parseNumStr(m[1]);
        return n !== null && n === volNum;
    }

    function dedupVolumeNumber(title) {
        if (!title) return title;
        var vhm = title.match(VOL_HEAD_RE);
        if (!vhm) return title;
        var volNum = parseNumStr(vhm[1]);
        if (volNum === null) return title;

        var headEnd = vhm[0].length;
        var head = title.substring(0, headEnd).replace(/\s+$/, '');
        var tail = title.substring(headEnd).trim();
        if (!tail) return title;

        var m2 = tail.match(VOL_HEAD_PREFIX_RE);
        if (m2) {
            var n2 = parseNumStr(m2[1]);
            if (n2 !== null && n2 === volNum) {
                var rest = tail.substring(m2[0].length).trim();
                return rest ? (head + ' ' + rest) : head;
            }
        }
        var m3 = tail.match(VOL_HEAD_ONLY_RE);
        if (m3) {
            var n3 = parseNumStr(m3[1]);
            if (n3 !== null && n3 === volNum) return head;
        }
        return title;
    }

    function normalizeVolTitleSimple(title) {
        if (!title) return title;
        var t = String(title).trim();
        var m = t.match(VOL_HEAD_RE);
        if (!m) return t;
        var volNum = parseNumStr(m[1]);
        if (volNum === null) return t;
        var suffix = m[2] || DEFAULT_VOLUME_SUFFIX;
        var numStr = (volNum % 1 === 0) ? Math.floor(volNum).toString() : volNum.toString();
        return DI_CHAR + numStr + suffix;
    }

    function stripVolumeHeadFromTitle(title) {
        if (!title) return title;
        var t = String(title).trim();
        var m = t.match(VOL_HEAD_RE);
        if (!m) return title;
        var rest = t.substring(m[0].length).replace(/^[\s\u3000]+/, '');
        if (!rest) return title;
        return rest;
    }

    function detectDynamicSuffixes(titles, minCount, maxLen) {
        if (!titles || !titles.length) return { chars: [], strings: [] };
        if (minCount === undefined || minCount === null) minCount = DYN_SUFFIX_MIN_COUNT;
        if (maxLen === undefined || maxLen === null) maxLen = DYN_SUFFIX_MAX_LEN;
        var presetChars = SUFFIXES;
        var counter = {};
        var re = new RegExp(
            '(?:' + DI_CHAR + '|' + _charClass(PREFIX_SYMBOLS.join('')) + ')\\s*(?:' + DECIMAL_NUM_SRC + '|' + CHINESE_NUM_PATTERN + ')\\s*([\\u4e00-\\u9fa5]+)',
            'g'
        );
        for (var i = 0; i < titles.length; i++) {
            var t = titles[i];
            if (!t) continue;
            re.lastIndex = 0;
            var m;
            while ((m = re.exec(t)) !== null) {
                var seq = m[1];
                var limit = Math.min(seq.length, maxLen);
                for (var L = 1; L <= limit; L++) {
                    var cand = seq.substring(0, L);
                    if (presetChars.indexOf(cand.charAt(0)) !== -1) continue;
                    if (!counter[cand]) counter[cand] = 0;
                    counter[cand]++;
                }
            }
        }
        var chars = [];
        var strings = [];
        for (var key in counter) {
            if (counter[key] >= minCount) {
                if (key.length === 1) chars.push(key);
                else strings.push(key);
            }
        }
        strings.sort(function (a, b) { return b.length - a.length; });
        return { chars: chars, strings: strings };
    }

    function buildExtendedSuffixRegexes(dynResult) {
        var dynChars = (dynResult && dynResult.chars) || [];
        var dynStrings = (dynResult && dynResult.strings) || [];
        var chapCharSet = CHAPTER_SUFFIXES + dynChars.join('');
        var allCharSet  = chapCharSet + VOLUME_SUFFIXES;
        var chapClass   = '[' + _escapeCharClass(chapCharSet) + ']';
        var allClass    = '[' + _escapeCharClass(allCharSet) + ']';
        var stringsAlt  = dynStrings.length > 0
            ? '(?:' + dynStrings.map(_escapeRegExp).join('|') + ')'
            : null;
        var chapSuffixAlt = stringsAlt
            ? '(?:' + stringsAlt + '|' + chapClass + ')'
            : chapClass;
        var allSuffixAlt = stringsAlt
            ? '(?:' + stringsAlt + '|' + allClass + ')'
            : allClass;
        var chapSingleRE = new RegExp('^(.*?)(' + NUM_PATTERN + ')(' + chapSuffixAlt + ')(.*)$');
        var chapRangeRE  = new RegExp('^(.*?)(' + NUM_PATTERN + ')-(' + NUM_PATTERN + ')(' + chapSuffixAlt + ')(.*)$');
        var volSingleRE  = new RegExp('^(.*?)(' + NUM_PATTERN + ')(' + allSuffixAlt + ')(.*)$');
        var compactRE    = new RegExp('^(' + DI_CHAR + '?\\s*)(' + DECIMAL_NUM_SRC + ')\\s*(' + COMPACT_SUBNUM_SEP_CLASS + ')\\s*(' + DECIMAL_NUM_SRC + ')\\s*(' + allSuffixAlt + ')(.*)$');
        var sortRangeRE  = new RegExp('^(.*?)(' + NUM_PATTERN + ')\\s*-\\s*(' + NUM_PATTERN + ')(' + allSuffixAlt + ')(.*)$');
        var sortSingleRE = new RegExp('^(.*?)(' + NUM_PATTERN + ')(' + allSuffixAlt + ')(.*)$');
        return {
            dynChars: dynChars,
            dynStrings: dynStrings,
            chapSuffixAlt: chapSuffixAlt,
            allSuffixAlt: allSuffixAlt,
            chapSingleRE: chapSingleRE,
            chapRangeRE: chapRangeRE,
            volSingleRE: volSingleRE,
            compactSubnumRE: compactRE,
            sortRangeRE: sortRangeRE,
            sortSingleRE: sortSingleRE
        };
    }

    function rewriteBonusNumTitle(s, defaultSuffix) {
        if (!s || typeof s !== 'string') return s;
        var m = s.match(BONUS_NUM_RE);
        if (!m) return s;
        var word   = BONUS_WORD_MAP[m[1]] || m[1];
        var numStr = normalizeNumberStr(m[2]) || m[2];
        var rest   = (m[3] || '').trim();

        var suffix = defaultSuffix || FALLBACK_SUFFIX;
        if (rest.length > 0 && SUFFIXES.indexOf(rest[0]) !== -1) {
            suffix = rest[0];
            rest   = rest.substring(1).trim();
        }

        return word + DI_CHAR + numStr + suffix + (rest ? ' ' + rest : '');
    }

    function unifySuffixesByVote(arr, parseTitle, dynResult) {
        var segments = [];
        var curSeg   = [];
        var lastInfo = null;
        var curType  = null;
        var bonusMap = {};
        var dynChars = (dynResult && dynResult.chars) || [];
        var dynStrings = (dynResult && dynResult.strings) || [];
        var dynAll = dynChars.concat(dynStrings);

        function isChapterSuffix(suf) {
            if (!suf) return false;
            if (CHAPTER_SUFFIXES.indexOf(suf) !== -1) return true;
            if (dynAll.indexOf(suf) !== -1) return true;
            return false;
        }

        for (var i = 0; i < arr.length; i++) {
            var title = arr[i].title;
            var isVolMarker = isVolumeMarker(title);
            var isSpecial = isSpecialTitle(title);

            if (isSpecial) {
                curSeg.push({ idx: i, isSkip: true });
                continue;
            }

            var parsed = parseTitle(title);
            var entryType = null;
            if (isVolMarker) {
                entryType = 'volume';
            } else if (parsed && parsed.isValid && parsed.suffix) {
                if (VOLUME_SUFFIXES.indexOf(parsed.suffix) !== -1) {
                    entryType = 'volume';
                } else if (isChapterSuffix(parsed.suffix)) {
                    entryType = 'chapter';
                }
            }

            if (parsed && parsed.isValid && isBonusNormPrefix(parsed.normPrefix)) {
                if (!bonusMap[parsed.normPrefix]) bonusMap[parsed.normPrefix] = [];
                bonusMap[parsed.normPrefix].push({ idx: i, parsed: parsed, info: null });
                continue;
            }

            if (entryType !== null && curType !== null && entryType !== curType) {
                if (curSeg.length) segments.push(curSeg);
                curSeg = [];
                lastInfo = null;
            }
            if (entryType !== null) curType = entryType;

            if (isVolMarker) {
                curSeg.push({ idx: i, isSkip: true });
                continue;
            }

            if (parsed && parsed.isValid && typeof parsed.number === 'number') {
                if (parsed.isSubNum || POST_ANCHOR_ALIAS_RE.test(parsed.originalTitle || '')) {
                    curSeg.push({ idx: i, parsed: parsed, info: null });
                    if (parsed.isSubNum && typeof parsed.mainNum === 'number') {
                        lastInfo = {
                            normPrefix: parsed.normPrefix,
                            rawSuffix:  parsed.suffix,
                            normSuffix: parsed.normSuffix,
                            number:     parsed.mainNum,
                            endNumber:  parsed.mainNum
                        };
                    }
                    continue;
                }

                var info = {
                    normPrefix: parsed.normPrefix,
                    rawSuffix:  parsed.suffix,
                    normSuffix: parsed.normSuffix,
                    number:     parsed.number,
                    endNumber:  parsed.isRange ? parsed.endNumber : parsed.number
                };

                var isContinuous = false;
                if (lastInfo && info.normPrefix === lastInfo.normPrefix) {
                    var gapFromEnd = info.number - lastInfo.endNumber;
                    if (gapFromEnd >= -0.5 && gapFromEnd <= UNIFY_MAX_GAP) {
                        isContinuous = true;
                    }
                }

                if (isContinuous) {
                    curSeg.push({ idx: i, parsed: parsed, info: info });
                } else {
                    if (curSeg.length) segments.push(curSeg);
                    curSeg = [{ idx: i, parsed: parsed, info: info }];
                }
                lastInfo = info;
            } else {
                curSeg.push({ idx: i, isNoise: true });
            }
        }
        if (curSeg.length) segments.push(curSeg);

        for (var np in bonusMap) {
            if (bonusMap.hasOwnProperty(np) && bonusMap[np].length > 0) {
                segments.push(bonusMap[np]);
            }
        }

        for (var s = 0; s < segments.length; s++) {
            var seg = segments[s];
            if (seg.length <= 1) continue;

            var suffixCount = {};
            for (var i = 0; i < seg.length; i++) {
                var p = seg[i].parsed;
                if (!p) continue;
                if (isSpecialTitle(p.originalTitle || '')) continue;
                if (!p.suffix) continue;
                suffixCount[p.suffix] = (suffixCount[p.suffix] || 0) + 1;
            }
            var uniqueSuffixes = Object.keys(suffixCount);
            var maxSuffix = null;
            if (uniqueSuffixes.length > 1) {
                var maxCount = 0, isTie = false;
                for (var rs in suffixCount) {
                    if (suffixCount[rs] > maxCount) {
                        maxCount = suffixCount[rs];
                        maxSuffix = rs;
                        isTie = false;
                    } else if (suffixCount[rs] === maxCount) {
                        isTie = true;
                    }
                }
                if (isTie || maxSuffix === null) {
                    for (var i = 0; i < seg.length; i++) {
                        var p2 = seg[i].parsed;
                        if (p2 && !isSpecialTitle(p2.originalTitle || '')) {
                            maxSuffix = p2.normSuffix;
                            break;
                        }
                    }
                }
            }

            for (var i = 0; i < seg.length; i++) {
                var parsed2 = seg[i].parsed;
                if (!parsed2) continue;
                if (isSpecialTitle(parsed2.originalTitle || '')) continue;

                var targetPrefix = mapPrefixAlias(parsed2.prefix);

                var targetSuffix = parsed2.suffix;
                if (maxSuffix && parsed2.suffix !== maxSuffix) {
                    targetSuffix = maxSuffix;
                }

                var forceRebuild = parsed2.isSubNum
                    && !/^\d+$/.test(parsed2.sub)
                    && SUB_CN_ORDER[parsed2.sub] === undefined
                    && SUB_WORD_ORDER[parsed2.sub] === undefined;

                if (!forceRebuild && parsed2.prefix === targetPrefix && parsed2.suffix === targetSuffix) continue;

                var newTitle;
                if (parsed2.isSubNum) {
                    var prePrefix = (targetPrefix || '').replace(DI_TAIL_RE, '');
                    var rebuilt = normalizeSubNumberTitle(
                        String(parsed2.mainNum),
                        targetSuffix,
                        parsed2.sub,
                        parsed2.subRest,
                        parsed2.subPos || 'start'
                    );
                    newTitle = prePrefix + rebuilt;
                } else if (parsed2.isRange) {
                    var rangeNumStr = parsed2.number + '-' + parsed2.endNumber;
                    newTitle = targetPrefix + rangeNumStr + targetSuffix + (parsed2.rest || '');
                } else {
                    var numStr = (parsed2.number % 1 === 0) ? Math.floor(parsed2.number).toString() : parsed2.number.toString();
                    newTitle = targetPrefix + numStr + targetSuffix + (parsed2.rest || '');
                }
                arr[seg[i].idx].title = newTitle;
            }
        }
    }

    return {

        CN_NUM_CHARS: CN_NUM_CHARS,
        VOLUME_SUFFIXES: VOLUME_SUFFIXES,
        CHAPTER_SUFFIXES: CHAPTER_SUFFIXES,
        PREFIX_SYMBOLS: PREFIX_SYMBOLS,
        RANGE_SEP_CHARS: RANGE_SEP_CHARS,
        COMPACT_SUBNUM_SEP_CHARS: COMPACT_SUBNUM_SEP_CHARS,
        COMPACT_SUBNUM_SEP_CLASS: COMPACT_SUBNUM_SEP_CLASS,
        SUFFIXES: SUFFIXES,
        SUFFIX_CLASS: SUFFIX_CLASS,
        CHAPTER_AND_EXTRA: CHAPTER_AND_EXTRA,
        SUBNUM_SEP: SUBNUM_SEP,
        DYN_SUFFIX_MIN_COUNT: DYN_SUFFIX_MIN_COUNT,
        DYN_SUFFIX_MAX_LEN: DYN_SUFFIX_MAX_LEN,

        DI_CHAR: DI_CHAR,
        DI_PREFIX_END_RE: DI_PREFIX_END_RE,
        DI_TAIL_RE: DI_TAIL_RE,
        UNTITLED_PLACEHOLDER: UNTITLED_PLACEHOLDER,
        DEFAULT_VOLUME_SUFFIX: DEFAULT_VOLUME_SUFFIX,
        PRE_ANCHOR_PRIMARY: PRE_ANCHOR_PRIMARY,
        HAS_NUM_OR_DI_RE: HAS_NUM_OR_DI_RE,

        BOOK_TITLE_OPEN: BOOK_TITLE_OPEN,
        BOOK_TITLE_CLOSE: BOOK_TITLE_CLOSE,
        SUB_BRACKET_OPEN_CHARS: SUB_BRACKET_OPEN_CHARS,
        SUB_BRACKET_CLOSE_CHARS: SUB_BRACKET_CLOSE_CHARS,
        TITLE_PREFIX_WORDS: TITLE_PREFIX_WORDS,
        BRACKET_OPEN_CHARS: BRACKET_OPEN_CHARS,
        BRACKET_CLOSE_CHARS: BRACKET_CLOSE_CHARS,
        BRACKET_EXTRA_OPEN: BRACKET_EXTRA_OPEN,
        BRACKET_EXTRA_CLOSE: BRACKET_EXTRA_CLOSE,
        BRACKET_KEYWORD_CHARS: BRACKET_KEYWORD_CHARS,
        LEADING_PUNCTUATION: LEADING_PUNCTUATION,
        ONLY_PUNCTUATION: ONLY_PUNCTUATION,
        TRAILING_NOTE_PAIRS: TRAILING_NOTE_PAIRS,
        TRAILING_NOTE_REGEXES: TRAILING_NOTE_REGEXES,
        TITLE_NON_BODY_PREFIX_RE: TITLE_NON_BODY_PREFIX_RE,
        LEADING_RANDOM_ANCHOR_RE: LEADING_RANDOM_ANCHOR_RE,
        LEADING_BRACKETED_CHAPTER_RE: LEADING_BRACKETED_CHAPTER_RE,
        LEADING_BRACKETED_BARE_NUM_RE: LEADING_BRACKETED_BARE_NUM_RE,
        stripLeadingBracketWrapper: stripLeadingBracketWrapper,

        ENGLISH_CHAPTER_PAT: ENGLISH_CHAPTER_PAT,
        ENGLISH_SECTION_PAT: ENGLISH_SECTION_PAT,
        ENGLISH_PART_PAT: ENGLISH_PART_PAT,
        ENGLISH_EPISODE_PAT: ENGLISH_EPISODE_PAT,
        ENGLISH_VOLUME_PAT: ENGLISH_VOLUME_PAT,
        ENGLISH_RANGE_PAT: ENGLISH_RANGE_PAT,

        PRE_ANCHOR_WORDS: PRE_ANCHOR_WORDS,
        POST_ANCHOR_WORDS: POST_ANCHOR_WORDS,
        RANDOM_ANCHOR_WORDS: RANDOM_ANCHOR_WORDS,
        RANDOM_ANCHOR_ALL_WORDS: RANDOM_ANCHOR_ALL_WORDS,
        SPECIAL_WORDS: SPECIAL_WORDS,
        SPECIAL_WORDS_PATTERN: SPECIAL_WORDS_PATTERN,
        POST_ANCHOR_ALIAS_WORDS: POST_ANCHOR_ALIAS_WORDS,
        BONUS_ALIAS_WORDS: BONUS_ALIAS_WORDS,

        VOLUME_PREFIX_DROP_WORDS: VOLUME_PREFIX_DROP_WORDS,
        VOLUME_ALIAS_PREFIXES: VOLUME_ALIAS_PREFIXES,
        CHAPTER_PREFIX_DROP_WORDS: CHAPTER_PREFIX_DROP_WORDS,
        CHAPTER_ALIAS_PREFIXES: CHAPTER_ALIAS_PREFIXES,

        SUB_CIRCLED_NUM: SUB_CIRCLED_NUM,
        SUB_CIRCLED_ALPHA: SUB_CIRCLED_ALPHA,
        SUB_ROMAN_UNICODE: SUB_ROMAN_UNICODE,
        SUB_CN_ORD: SUB_CN_ORD,
        SUB_TIANGAN: SUB_TIANGAN,
        SUB_DIZHI: SUB_DIZHI,
        SUB_CN_NUM_ONE: SUB_CN_NUM_ONE,
        SUB_WORD_ALIASES: SUB_WORD_ALIASES,
        SUB_VER_SUFFIX_CHARS: SUB_VER_SUFFIX_CHARS,
        SUB_ATOM_SRC: SUB_ATOM_SRC,

        SUFFIX_ALIAS_MAP: SUFFIX_ALIAS_MAP,
        PREFIX_ALIAS_MAP: PREFIX_ALIAS_MAP,
        BONUS_WORD_MAP: BONUS_WORD_MAP,
        TYPE_SUFFIX_MAP: TYPE_SUFFIX_MAP,
        ENGLISH_SUFFIX_MAP: ENGLISH_SUFFIX_MAP,
        ENGLISH_PREFIX_ALIASES: ENGLISH_PREFIX_ALIASES,
        ENGLISH_ALIAS_TO_KEY: ENGLISH_ALIAS_TO_KEY,
        EXCLUDED_WORD_MAP: EXCLUDED_WORD_MAP,
        EXCLUDED_PREFIX_WORD_MAP: EXCLUDED_PREFIX_WORD_MAP,
        CN_NUM_MAP: CN_NUM_MAP,
        CN_UNIT_MAP: CN_UNIT_MAP,
        ROMAN_MAP: ROMAN_MAP,
        CN_NON_DIGIT_CHARS: CN_NON_DIGIT_CHARS,
        CN_PURE_DIGIT_CHARS: CN_PURE_DIGIT_CHARS,
        SUB_CIRCLED_NUM_MAP: SUB_CIRCLED_NUM_MAP,
        SUB_CIRCLED_ALPHA_MAP: SUB_CIRCLED_ALPHA_MAP,
        SUB_ROMAN_UNICODE_MAP: SUB_ROMAN_UNICODE_MAP,
        SUB_TIANGAN_MAP: SUB_TIANGAN_MAP,
        SUB_DIZHI_MAP: SUB_DIZHI_MAP,
        SUB_CN_NUM_ONE_MAP: SUB_CN_NUM_ONE_MAP,
        SUB_CN_ORDER: SUB_CN_ORDER,
        SUB_WORD_ORDER: SUB_WORD_ORDER,
        EXCLUDED_FIRST_CHAR_INDEX: EXCLUDED_FIRST_CHAR_INDEX,

        MERGE_GAP: MERGE_GAP,
        VOLUME_MIN_CHAPTERS: VOLUME_MIN_CHAPTERS,
        UNIFY_MAX_GAP: UNIFY_MAX_GAP,

        DECIMAL_NUM_SRC: DECIMAL_NUM_SRC,
        CHINESE_NUM_PATTERN: CHINESE_NUM_PATTERN,
        CN_NUM_WITH_ASCII_CLASS: CN_NUM_WITH_ASCII_CLASS,
        VOLUME_SUFFIX_PATTERN: VOLUME_SUFFIX_PATTERN,
        CHAPTER_SUFFIX_PATTERN: CHAPTER_SUFFIX_PATTERN,
        NUM_PATTERN: NUM_PATTERN,
        ROMAN_PATTERN: ROMAN_PATTERN,
        SEPARATOR_PATTERN: SEPARATOR_PATTERN,

        HAS_ANY_NUM_MARKER_RE: HAS_ANY_NUM_MARKER_RE,
        CHAPTER_NUM_TEST_RE: CHAPTER_NUM_TEST_RE,

        PREFIX_STRIP_RE: PREFIX_STRIP_RE,
        DI_PREFIX_TEST_RE: DI_PREFIX_TEST_RE,
        DECIMAL_LEADING_TEST_RE: DECIMAL_LEADING_TEST_RE,

        CN_PURE_DIGIT_RE: CN_PURE_DIGIT_RE,
        CN_FLOAT_RE: CN_FLOAT_RE,
        SUFFIX_RE: SUFFIX_RE,
        EXCLUDED_RE: EXCLUDED_RE,
        PREFIX_RE: PREFIX_RE,
        PREFIX_CLEAN_RE: PREFIX_CLEAN_RE,
        BOOK_TITLE_RE: BOOK_TITLE_RE,
        TITLE_PREFIX_WORD_RE: TITLE_PREFIX_WORD_RE,
        BRACKET_KEYWORD_RE: BRACKET_KEYWORD_RE,
        LEADING_PUNCTUATION_RE: LEADING_PUNCTUATION_RE,
        ONLY_PUNCT_RE: ONLY_PUNCT_RE,
        LEADING_ORDINAL_RE: LEADING_ORDINAL_RE,
        VOLUME_MARKER_RE: VOLUME_MARKER_RE,
        CHAPTER_MARKER_TEST_RE: CHAPTER_MARKER_TEST_RE,
        DIGIT_CHAPTER_RE: DIGIT_CHAPTER_RE,
        CN_CHAPTER_RE: CN_CHAPTER_RE,
        SPECIAL_TITLE_RE: SPECIAL_TITLE_RE,
        POST_ANCHOR_ALIAS_RE: POST_ANCHOR_ALIAS_RE,
        RANDOM_ANCHOR_ALL_RE: RANDOM_ANCHOR_ALL_RE,
        POST_ANCHOR_WORDS_RE: POST_ANCHOR_WORDS_RE,
        DUP_CHAPTER_RE: DUP_CHAPTER_RE,
        DUP_ORDINAL_HEAD_RE: DUP_ORDINAL_HEAD_RE,
        BONUS_NUM_RE: BONUS_NUM_RE,
        GENERAL_RANGE_RE: GENERAL_RANGE_RE,
        PURE_NUM_RANGE_RE: PURE_NUM_RANGE_RE,
        CHAP_NO_SUFFIX_RANGE_RE: CHAP_NO_SUFFIX_RANGE_RE,
        COMPACT_SUBNUM_RE: COMPACT_SUBNUM_RE,
        COMPACT_LOOKALIKE_RE: COMPACT_LOOKALIKE_RE,
        HAS_CHAP_OR_VOL_RE: HAS_CHAP_OR_VOL_RE,
        SUB_START_REGEXES: SUB_START_REGEXES,
        SUB_END_REGEXES: SUB_END_REGEXES,
        SUB_LEADING_RE: SUB_LEADING_RE,
        VOL_HEAD_PREFIX_RE: VOL_HEAD_PREFIX_RE,
        VOL_HEAD_ONLY_RE: VOL_HEAD_ONLY_RE,
        SPACES_RE: SPACES_RE,
        TRIM_SPACES_RE: TRIM_SPACES_RE,

        VOL_HEAD_RE: VOL_HEAD_RE,
        SUB_VOL_PREFIX_RE: SUB_VOL_PREFIX_RE,
        CHAPTER_MARKER_POS_RE: CHAPTER_MARKER_POS_RE,
        CHAPTER_MARKER_ANCHOR_RE: CHAPTER_MARKER_ANCHOR_RE,
        SUB_VER_NUM_RE: SUB_VER_NUM_RE,
        SUB_VER_CN_RE: SUB_VER_CN_RE,

        VOL_PREFIX_ONLY_RE: VOL_PREFIX_ONLY_RE,
        VOL_NUM_RE: VOL_NUM_RE,
        VOL_NUM_SUF_RE: VOL_NUM_SUF_RE,
        VOL_NUM_ONLY_RE: VOL_NUM_ONLY_RE,
        LEADING_ZERO_DI_RE: LEADING_ZERO_DI_RE,
        SEP_ONLY_TAIL_RE: SEP_ONLY_TAIL_RE,
        SEP_WS_TAIL_RE: SEP_WS_TAIL_RE,
        NUM_SUFFIX_STR_RE: NUM_SUFFIX_STR_RE,
        STD_CHAP_RE: STD_CHAP_RE,
        ONLY_SUFFIXES_RE: ONLY_SUFFIXES_RE,
        PURE_NUM_REST_RE: PURE_NUM_REST_RE,
        BARE_NUM_REST_RE: BARE_NUM_REST_RE,
        FIRST_NUM_RE: FIRST_NUM_RE,
        P_NUM_ONLY_RE: P_NUM_ONLY_RE,
        ANY_NUM_RE: ANY_NUM_RE,
        CHAPTER_WORD_RE: CHAPTER_WORD_RE,
        SECTION_WORD_RE: SECTION_WORD_RE,
        PART_WORD_RE: PART_WORD_RE,
        EPISODE_WORD_RE: EPISODE_WORD_RE,
        VOLUME_WORD_RE: VOLUME_WORD_RE,

        SH_NUM_ONLY_RE: SH_NUM_ONLY_RE,
        SH_NUM_SPACE_RE: SH_NUM_SPACE_RE,
        SH_NUM_SUFFIX_RE: SH_NUM_SUFFIX_RE,
        SH_CN_ONLY_RE: SH_CN_ONLY_RE,
        SH_CN_SPACE_RE: SH_CN_SPACE_RE,
        SH_CN_SUFFIX_RE: SH_CN_SUFFIX_RE,
        SH_DI_CN_SUFFIX_RE: SH_DI_CN_SUFFIX_RE,
        SH_DI_NUM_BEF_RE: SH_DI_NUM_BEF_RE,
        SH_ROMAN_ONLY_RE: SH_ROMAN_ONLY_RE,
        SH_ROMAN_SPACE_RE: SH_ROMAN_SPACE_RE,
        SH_ROMAN_SUFFIX_RE: SH_ROMAN_SUFFIX_RE,
        SH_NUM_SEP_RE: SH_NUM_SEP_RE,

        BRACKET_STRIP_O_RE: BRACKET_STRIP_O_RE,
        BRACKET_STRIP_C_RE: BRACKET_STRIP_C_RE,
        BRACKET_NUM_RE: BRACKET_NUM_RE,
        LEAD_SEP_RE: LEAD_SEP_RE,
        EXTRA_CHAP_RE: EXTRA_CHAP_RE,

        P_NUM_SEP_RE: P_NUM_SEP_RE,
        P_NUM_SUFFIX_RE: P_NUM_SUFFIX_RE,
        P_CN_SUFFIX_RE: P_CN_SUFFIX_RE,
        P_NUM_SPACE_RE: P_NUM_SPACE_RE,
        P_CN_SPACE_RE: P_CN_SPACE_RE,
        P_CN_ONLY_RE: P_CN_ONLY_RE,
        P_DI_NUM_SUF_RE: P_DI_NUM_SUF_RE,
        P_DI_CN_SUF_RE: P_DI_CN_SUF_RE,
        P_DI_NUM_RE: P_DI_NUM_RE,
        P_DI_CN_RE: P_DI_CN_RE,
        P_DI_ROMAN_SUF_RE: P_DI_ROMAN_SUF_RE,
        P_ROMAN_SUF_RE: P_ROMAN_SUF_RE,
        P_DI_ROMAN_RE: P_DI_ROMAN_RE,
        P_ROMAN_SPACE_RE: P_ROMAN_SPACE_RE,
        P_ROMAN_ONLY_RE: P_ROMAN_ONLY_RE,

        CHAP_RANGE_RE: CHAP_RANGE_RE,
        CHAP_SINGLE_RE: CHAP_SINGLE_RE,
        VOL_SINGLE_RE: VOL_SINGLE_RE,

        SORT_RANGE_RE: SORT_RANGE_RE,
        SORT_SINGLE_RE: SORT_SINGLE_RE,
        CHAP_SUF_CAP_RE: CHAP_SUF_CAP_RE,
        CHAP_SUF_RE: CHAP_SUF_RE,

        RANGE_VALID_RE: RANGE_VALID_RE,
        EN_RANGE_RE: EN_RANGE_RE,

        SEP_AFTER_NUM_RE: SEP_AFTER_NUM_RE,

        getStripRe: getStripRe,
        stripTrailingNotes: stripTrailingNotes,
        convertEnglishRange: convertEnglishRange,

        getDefaultSuffix: getDefaultSuffix,
        normalizeSuffix: normalizeSuffix,
        getExcludedWords: getExcludedWords,
        startsWithExcludedWord: startsWithExcludedWord,
        isExcludedPrefixWord: isExcludedPrefixWord,
        chineseToInteger: chineseToInteger,
        chineseToNumber: chineseToNumber,
        normalizeNumberStr: normalizeNumberStr,
        parseNumStr: parseNumStr,
        romanToNumber: romanToNumber,
        parseSubNumber: parseSubNumber,
        subOrderOf: subOrderOf,
        normalizeSubNumberTitle: normalizeSubNumberTitle,

        isSpecialTitle: isSpecialTitle,
        isPreAnchorSpecial: isPreAnchorSpecial,
        isPostAnchorSpecial: isPostAnchorSpecial,
        parseVolumeMarker: parseVolumeMarker,
        isVolumeMarker: isVolumeMarker,
        isVolumePrefix: isVolumePrefix,
        isVolumeItem: isVolumeItem,
        isValidRange: isValidRange,
        isRangeFormat: isRangeFormat,
        isExcludedRange: isExcludedRange,
        isSimplePrefix: isSimplePrefix,

        normalizeVolumePrefix: normalizeVolumePrefix,
        normalizeChapterPrefix: normalizeChapterPrefix,
        mapPrefixAlias: mapPrefixAlias,
        isBonusNormPrefix: isBonusNormPrefix,
        stripDuplicateVolHead: stripDuplicateVolHead,
        stripDuplicateOrdinalHead: stripDuplicateOrdinalHead,
        isDuplicateVolHeadOnly: isDuplicateVolHeadOnly,
        dedupVolumeNumber: dedupVolumeNumber,
        normalizeVolTitleSimple: normalizeVolTitleSimple,
        stripVolumeHeadFromTitle: stripVolumeHeadFromTitle,
        detectDynamicSuffixes: detectDynamicSuffixes,
        buildExtendedSuffixRegexes: buildExtendedSuffixRegexes,
        rewriteBonusNumTitle: rewriteBonusNumTitle,

        unifySuffixesByVote: unifySuffixesByVote
    };
})();
function getChapter(title, stripSuffix) {
    const { java, source, cookie, cache, book } = this;

    if (!stripSuffix) stripSuffix = '';

    var U = CHAPTER_UTILS;

    var DI_CHAR              = U.DI_CHAR;
    var DI_PREFIX_END_RE     = U.DI_PREFIX_END_RE;
    var DI_TAIL_RE           = U.DI_TAIL_RE;
    var UNTITLED_PLACEHOLDER = U.UNTITLED_PLACEHOLDER;
    var SUFFIXES             = U.SUFFIXES;
    var SEPARATOR_PATTERN    = U.SEPARATOR_PATTERN;
    var SEP_AFTER_NUM_RE     = U.SEP_AFTER_NUM_RE;
    var HAS_NUM_OR_DI_RE     = U.HAS_NUM_OR_DI_RE;
    var COMPACT_LOOKALIKE_RE = U.COMPACT_LOOKALIKE_RE;

    var SUFFIX_RE         = U.SUFFIX_RE;
    var EXCLUDED_RE       = U.EXCLUDED_RE;
    var PREFIX_CLEAN_RE   = U.PREFIX_CLEAN_RE;
    var DUP_CHAPTER_RE    = U.DUP_CHAPTER_RE;
    var GENERAL_RANGE_RE  = U.GENERAL_RANGE_RE;
    var PURE_NUM_RANGE_RE = U.PURE_NUM_RANGE_RE;
    var COMPACT_SUBNUM_RE = U.COMPACT_SUBNUM_RE;

    var BOOK_TITLE_RE          = U.BOOK_TITLE_RE;
    var TITLE_PREFIX_WORD_RE   = U.TITLE_PREFIX_WORD_RE;
    var BRACKET_KEYWORD_RE     = U.BRACKET_KEYWORD_RE;
    var LEADING_PUNCTUATION_RE = U.LEADING_PUNCTUATION_RE;

    var ENGLISH_SUFFIX_MAP = U.ENGLISH_SUFFIX_MAP;
    var defaultSuffix      = U.getDefaultSuffix(book && book.type);

    var VOLUME_PREFIX_DROP_WORDS  = U.VOLUME_PREFIX_DROP_WORDS;
    var CHAPTER_PREFIX_DROP_WORDS = U.CHAPTER_PREFIX_DROP_WORDS;

    var SUB_LEADING_RE = U.SUB_LEADING_RE;

    var startsWithExcludedWord  = U.startsWithExcludedWord;
    var isExcludedPrefixWord    = U.isExcludedPrefixWord;
    var chineseToNumber         = U.chineseToNumber;
    var normalizeNumberStr      = U.normalizeNumberStr;
    var romanToNumber           = U.romanToNumber;
    var isSimplePrefix          = U.isSimplePrefix;
    var parseSubNumber          = U.parseSubNumber;
    var normalizeSubNumberTitle = U.normalizeSubNumberTitle;
    var convertEnglishRange     = U.convertEnglishRange;
    var stripLeadingBracketWrapper = U.stripLeadingBracketWrapper;

    var VOL_NUM_RE          = U.VOL_NUM_RE;
    var VOL_NUM_SUF_RE      = U.VOL_NUM_SUF_RE;
    var LEADING_ZERO_DI_RE  = U.LEADING_ZERO_DI_RE;
    var SEP_ONLY_TAIL_RE    = U.SEP_ONLY_TAIL_RE;
    var SEP_WS_TAIL_RE      = U.SEP_WS_TAIL_RE;
    var NUM_SUFFIX_STR_RE   = U.NUM_SUFFIX_STR_RE;
    var STD_CHAP_RE         = U.STD_CHAP_RE;
    var ONLY_SUFFIXES_RE    = U.ONLY_SUFFIXES_RE;
    var ONLY_PUNCT_RE       = U.ONLY_PUNCT_RE;
    var PURE_NUM_REST_RE    = U.PURE_NUM_REST_RE;
    var FIRST_NUM_RE        = U.FIRST_NUM_RE;
    var P_NUM_ONLY_RE       = U.P_NUM_ONLY_RE;
    var ANY_NUM_RE          = U.ANY_NUM_RE;
    var CHAPTER_WORD_RE     = U.CHAPTER_WORD_RE;
    var SECTION_WORD_RE     = U.SECTION_WORD_RE;
    var PART_WORD_RE        = U.PART_WORD_RE;
    var EPISODE_WORD_RE     = U.EPISODE_WORD_RE;
    var VOLUME_WORD_RE      = U.VOLUME_WORD_RE;
    var SH_NUM_ONLY_RE      = U.SH_NUM_ONLY_RE;
    var SH_NUM_SPACE_RE     = U.SH_NUM_SPACE_RE;
    var SH_NUM_SUFFIX_RE    = U.SH_NUM_SUFFIX_RE;
    var SH_CN_ONLY_RE       = U.SH_CN_ONLY_RE;
    var SH_CN_SPACE_RE      = U.SH_CN_SPACE_RE;
    var SH_CN_SUFFIX_RE     = U.SH_CN_SUFFIX_RE;
    var SH_DI_CN_SUFFIX_RE  = U.SH_DI_CN_SUFFIX_RE;
    var SH_DI_NUM_BEF_RE    = U.SH_DI_NUM_BEF_RE;
    var SH_ROMAN_ONLY_RE    = U.SH_ROMAN_ONLY_RE;
    var SH_ROMAN_SPACE_RE   = U.SH_ROMAN_SPACE_RE;
    var SH_ROMAN_SUFFIX_RE  = U.SH_ROMAN_SUFFIX_RE;
    var SH_NUM_SEP_RE       = U.SH_NUM_SEP_RE;
    var BRACKET_STRIP_O_RE  = U.BRACKET_STRIP_O_RE;
    var BRACKET_STRIP_C_RE  = U.BRACKET_STRIP_C_RE;
    var BRACKET_NUM_RE      = U.BRACKET_NUM_RE;
    var EXTRA_CHAP_RE       = U.EXTRA_CHAP_RE;
    var LEAD_SEP_RE         = U.LEAD_SEP_RE;

    var P_NUM_SEP_RE        = U.P_NUM_SEP_RE;
    var P_NUM_SUFFIX_RE     = U.P_NUM_SUFFIX_RE;
    var P_CN_SUFFIX_RE      = U.P_CN_SUFFIX_RE;
    var P_NUM_SPACE_RE      = U.P_NUM_SPACE_RE;
    var P_CN_SPACE_RE       = U.P_CN_SPACE_RE;
    var P_CN_ONLY_RE        = U.P_CN_ONLY_RE;
    var P_DI_NUM_SUF_RE     = U.P_DI_NUM_SUF_RE;
    var P_DI_CN_SUF_RE      = U.P_DI_CN_SUF_RE;
    var P_DI_NUM_RE         = U.P_DI_NUM_RE;
    var P_DI_CN_RE          = U.P_DI_CN_RE;
    var P_DI_ROMAN_SUF_RE   = U.P_DI_ROMAN_SUF_RE;
    var P_ROMAN_SUF_RE      = U.P_ROMAN_SUF_RE;
    var P_DI_ROMAN_RE       = U.P_DI_ROMAN_RE;
    var P_ROMAN_SPACE_RE    = U.P_ROMAN_SPACE_RE;
    var P_ROMAN_ONLY_RE     = U.P_ROMAN_ONLY_RE;

    function trimLeadingZeros(numStr) {
        var trimmed = numStr.replace(/^0+/, '');
        return trimmed === '' ? '0' : trimmed;
    }

    function convertTitle(input) {
        var s = input;

        if (!HAS_NUM_OR_DI_RE.test(s)) {
            return s;
        }

        if (COMPACT_LOOKALIKE_RE.test(s)) {
            return input;
        }

        s = s.replace(LEADING_ZERO_DI_RE, DI_CHAR + '$1$2');

        if (CHAPTER_PREFIX_DROP_WORDS.length > 0) {
            for (var _dwi = 0; _dwi < CHAPTER_PREFIX_DROP_WORDS.length; _dwi++) {
                var _dw = CHAPTER_PREFIX_DROP_WORDS[_dwi];
                if (s.indexOf(_dw) === 0) {
                    s = s.substring(_dw.length);
                    break;
                }
            }
        }

        var volNumMatch = s.match(VOL_NUM_RE);
        if (volNumMatch && !isExcludedPrefixWord(volNumMatch[1], volNumMatch[2])) {
            var volPrefix = volNumMatch[1];
            if (VOLUME_PREFIX_DROP_WORDS.indexOf(volPrefix) !== -1) volPrefix = '';
            var volNumRaw1 = /^\d+$/.test(volNumMatch[3]) ? volNumMatch[3].replace(/^0+(?=\d)/, '') : volNumMatch[3];
            var addDi1 = DI_PREFIX_END_RE.test(volPrefix) ? '' : DI_CHAR;
            s = volPrefix + addDi1 + volNumRaw1 + volNumMatch[2] + volNumMatch[4];
        }

        var volNumSuffixMatch = s.match(VOL_NUM_SUF_RE);
        if (volNumSuffixMatch) {
            var volPrefix2 = volNumSuffixMatch[1];
            if (VOLUME_PREFIX_DROP_WORDS.indexOf(volPrefix2) !== -1) volPrefix2 = '';
            var volNumRaw2 = volNumSuffixMatch[2].replace(/^0+(?=\d)/, '');
            var addDi2 = DI_PREFIX_END_RE.test(volPrefix2) ? '' : DI_CHAR;
            s = volPrefix2 + addDi2 + volNumRaw2 + volNumSuffixMatch[3] + volNumSuffixMatch[4];
        }

        var vp = U.parseVolumeMarker(s);
        if (vp) {
            if (vp.hasChapter) {
                var innerResult = convertTitle(vp.trimmedRest);
                return vp.normalizedPrefix + vp.sep + innerResult;
            } else {
                return vp.normalizedPrefix + vp.sep + (vp.trimmedRest || '');
            }
        }

        var numMatch = s.match(FIRST_NUM_RE);
        if (numMatch) {
            var afterNumIndex = numMatch[0].length;
            if (afterNumIndex < s.length) {
                var remainingAfter = s.substring(afterNumIndex);
                var excludedMatch = remainingAfter.match(EXCLUDED_RE);
                if (excludedMatch && excludedMatch.index === 0) {
                    var matchedWord = excludedMatch[0];
                    var afterExcluded = remainingAfter.substring(matchedWord.length);
                    var isSuffixWord = SUFFIXES.indexOf(matchedWord) !== -1;
                    var followedBySep = afterExcluded.length > 0 && SEP_AFTER_NUM_RE.test(afterExcluded);
                    if (!(isSuffixWord && followedBySep)) return input;
                }
            }
        }

        var pureRangeMatch = s.match(PURE_NUM_RANGE_RE);
        if (pureRangeMatch) {
            var prStartStr = trimLeadingZeros(pureRangeMatch[1]);
            var prEndStr   = trimLeadingZeros(pureRangeMatch[2]);
            if (parseFloat(prEndStr) > parseFloat(prStartStr)) {
                return input;
            }
            return normalizeSubNumberTitle(prStartStr, defaultSuffix, prEndStr, '', 'start');
        }

        var compactMatch = s.match(COMPACT_SUBNUM_RE);
        if (compactMatch) {
            return input;
        }

        var generalRangeMatch = s.match(GENERAL_RANGE_RE);
        if (generalRangeMatch) {
            var gPrefix = generalRangeMatch[1];
            if (!isSimplePrefix(gPrefix)) return input;
            var gStart  = parseFloat(generalRangeMatch[2]);
            var gEnd    = parseFloat(generalRangeMatch[3]);
            var gSuffix = generalRangeMatch[4];
            var gRest   = (generalRangeMatch[5] || '').trim();
            if (gEnd > gStart && !startsWithExcludedWord(gRest, gSuffix)) {
                var outPrefix = gPrefix || DI_CHAR;
                var rangeResult = outPrefix + trimLeadingZeros(generalRangeMatch[2])
                                + '-' + trimLeadingZeros(generalRangeMatch[3]) + gSuffix;
                if (gRest) rangeResult += ' ' + gRest;
                return rangeResult;
            }
        }

        var enRange = convertEnglishRange(s);
        if (enRange !== null) return enRange;

        var numSuffixMatch = s.match(NUM_SUFFIX_STR_RE);
        if (numSuffixMatch) {
            var num  = trimLeadingZeros(numSuffixMatch[1]);
            var suff = numSuffixMatch[2];
            var rest = (numSuffixMatch[3] || '').trim();
            rest = rest.replace(SEP_ONLY_TAIL_RE, '');
            if (!startsWithExcludedWord(rest, suff)) {
                var result = DI_CHAR + num + suff;
                if (rest) result += ' ' + rest;
                return result;
            }
        }

        var pureNumMatch = s.match(PURE_NUM_REST_RE);
        if (pureNumMatch && pureNumMatch[1].length > 0) {
            var pnum  = trimLeadingZeros(pureNumMatch[1]);
            var prest = (pureNumMatch[3] || '').trim();
            prest = prest.replace(SEP_ONLY_TAIL_RE, '');

            var dupMatch = prest.match(DUP_CHAPTER_RE);
            if (dupMatch) {
                var newNumRaw     = dupMatch[1];
                var newSuffixChar = dupMatch[2];
                var afterDup      = (dupMatch[3] || '').trim();
                if (!startsWithExcludedWord(afterDup, newSuffixChar)) {
                    var newNumStr = normalizeNumberStr(newNumRaw) || newNumRaw;
                    afterDup = afterDup.replace(SEP_ONLY_TAIL_RE, '');
                    var dupResult = DI_CHAR + newNumStr + newSuffixChar;
                    if (afterDup) dupResult += ' ' + afterDup;
                    return dupResult;
                }
            }
            var resultNum = DI_CHAR + pnum + defaultSuffix;
            if (prest) resultNum += ' ' + prest;
            return resultNum;
        }

        if (U.isRangeFormat(s) && U.isValidRange(s)) return input;

        var stdMatch = s.match(STD_CHAP_RE);
        if (stdMatch) {
            var suffixPart = stdMatch[3];
            var cleanedNum = trimLeadingZeros(stdMatch[2]);
            var restRaw    = stdMatch[4] || '';
            var restTrimmed = restRaw.trim();

            var isNumLeading = SUB_LEADING_RE.test(restTrimmed);

            if (!isNumLeading) {
                var subInfo = parseSubNumber(restRaw);
                if (subInfo) {
                    return normalizeSubNumberTitle(cleanedNum, suffixPart.trim(), subInfo.sub, subInfo.restAfter, subInfo.pos);
                }
            }

            var trimmedRest = restRaw.trim();
            trimmedRest = trimmedRest.replace(SEP_WS_TAIL_RE, '');

            var dupMatch2 = trimmedRest.match(DUP_CHAPTER_RE);
            if (dupMatch2) {
                var newNumRaw2     = dupMatch2[1];
                var newSuffixChar2 = dupMatch2[2];
                var afterDup2      = (dupMatch2[3] || '').trim();
                if (!startsWithExcludedWord(afterDup2, newSuffixChar2)) {
                    cleanedNum  = normalizeNumberStr(newNumRaw2) || newNumRaw2;
                    suffixPart  = newSuffixChar2;
                    trimmedRest = afterDup2.replace(SEP_WS_TAIL_RE, '');
                }
            }

            var base = DI_CHAR + cleanedNum + suffixPart;
            if (trimmedRest !== '') {
                var onlySuffix       = ONLY_SUFFIXES_RE.test(trimmedRest);
                var onlyPunctuation  = ONLY_PUNCT_RE.test(trimmedRest);
                var onlyPrefixSymbol = PREFIX_CLEAN_RE.test(trimmedRest);
                if (!onlySuffix && !onlyPunctuation && !onlyPrefixSymbol) base += ' ' + trimmedRest;
            }
            return base.trim();
        }

        function shouldConvert(s) {
            if (U.isRangeFormat(s) && !U.isValidRange(s)) {
                if (U.isExcludedRange(s)) return false;
                return true;
            }
            if (SH_NUM_ONLY_RE.test(s)) return true;
            if (SH_NUM_SPACE_RE.test(s)) return true;
            if (SH_NUM_SUFFIX_RE.test(s)) return true;
            if (SH_CN_ONLY_RE.test(s)) return true;
            if (SH_CN_SPACE_RE.test(s)) return true;
            if (SH_CN_SUFFIX_RE.test(s)) return true;
            if (SH_DI_CN_SUFFIX_RE.test(s)) return true;
            if (SH_DI_NUM_BEF_RE.test(s)) return true;

            var withoutBrackets = s.replace(BRACKET_STRIP_O_RE, '').replace(BRACKET_STRIP_C_RE, '');
            if (withoutBrackets !== s && BRACKET_NUM_RE.test(withoutBrackets)) return true;

            if (SH_ROMAN_ONLY_RE.test(s)) return true;
            if (SH_ROMAN_SPACE_RE.test(s)) return true;
            if (SH_ROMAN_SUFFIX_RE.test(s)) return true;
            if (SH_NUM_SEP_RE.test(s)) return true;
            return false;
        }

        if (!shouldConvert(s)) return s;

        var cleaned = s
            .replace(BOOK_TITLE_RE, '')
            .replace(TITLE_PREFIX_WORD_RE, '')
            .replace(PREFIX_CLEAN_RE, '')
            .replace(BRACKET_KEYWORD_RE, '')
            .replace(LEADING_PUNCTUATION_RE, '')
            .trim();
        if (cleaned === '') return input;

        var patterns = [
            { regex: P_NUM_SEP_RE,      keepSuffix: false, isFloat: true, isSeparator: true },
            { regex: P_NUM_SUFFIX_RE,   keepSuffix: true,  isFloat: true },
            { regex: P_CN_SUFFIX_RE,    keepSuffix: true,  isChineseFloat: true },
            { regex: P_NUM_SPACE_RE,    keepSuffix: false, isFloat: true },
            { regex: P_CN_SPACE_RE,     keepSuffix: false, isChineseFloat: true },
            { regex: P_NUM_ONLY_RE,     keepSuffix: false, isFloat: true },
            { regex: P_CN_ONLY_RE,      keepSuffix: false, isChineseFloat: true },
            { regex: CHAPTER_WORD_RE,   keepSuffix: false, isFloat: true, englishSuffix: 'chapter' },
            { regex: SECTION_WORD_RE,   keepSuffix: false, isFloat: true, englishSuffix: 'section' },
            { regex: PART_WORD_RE,      keepSuffix: false, isFloat: true, englishSuffix: 'part' },
            { regex: EPISODE_WORD_RE,   keepSuffix: false, isFloat: true, englishSuffix: 'episode' },
            { regex: VOLUME_WORD_RE,    keepSuffix: false, isFloat: true, englishSuffix: 'volume' },
            { regex: P_DI_NUM_SUF_RE,   keepSuffix: true,  isFloat: true },
            { regex: P_DI_CN_SUF_RE,    keepSuffix: true,  isChineseFloat: true },
            { regex: P_DI_NUM_RE,       keepSuffix: false, isFloat: true },
            { regex: P_DI_CN_RE,        keepSuffix: false, isChineseFloat: true },
            { regex: P_DI_ROMAN_SUF_RE, keepSuffix: true,  isRoman: true },
            { regex: P_ROMAN_SUF_RE,    keepSuffix: true,  isRoman: true },
            { regex: P_DI_ROMAN_RE,     keepSuffix: false, isRoman: true },
            { regex: P_ROMAN_SPACE_RE,  keepSuffix: false, isRoman: true },
            { regex: P_ROMAN_ONLY_RE,   keepSuffix: false, isRoman: true }
        ];

        var num = null, suffix = defaultSuffix, remaining = '', isFloat = false;

        for (var i = 0; i < patterns.length; i++) {
            var p = patterns[i];
            var match = cleaned.match(p.regex);
            if (match) {
                var rawNum = match[1];
                if (p.isSeparator) {
                    remaining = match[2].trim();
                    num = parseFloat(rawNum);
                    isFloat = (rawNum.indexOf('.') !== -1);
                    suffix = defaultSuffix;
                    break;
                }
                var matchedSuffix = '';
                if (p.keepSuffix && match[2]) matchedSuffix = match[2];
                else if (p.englishSuffix) matchedSuffix = ENGLISH_SUFFIX_MAP[p.englishSuffix];

                var tempRemaining = cleaned.replace(p.regex, '').trim();
                tempRemaining = tempRemaining.replace(LEAD_SEP_RE, '');
                tempRemaining = tempRemaining.replace(PREFIX_CLEAN_RE, '').trim();

                if (matchedSuffix && startsWithExcludedWord(tempRemaining, matchedSuffix)) continue;

                if (p.keepSuffix && match[2]) suffix = match[2];
                if (p.englishSuffix && ENGLISH_SUFFIX_MAP[p.englishSuffix]) suffix = ENGLISH_SUFFIX_MAP[p.englishSuffix];
                if (p.isFloat) { num = parseFloat(rawNum); isFloat = true; }
                else if (p.isChineseFloat) { num = chineseToNumber(rawNum); isFloat = (rawNum.indexOf('点') !== -1); }
                else if (p.isRoman) { num = romanToNumber(rawNum); isFloat = false; }
                if (num !== null && !isNaN(num)) { remaining = tempRemaining; break; }
            }
        }

        if (num === null) {
            var anyNum = cleaned.match(ANY_NUM_RE);
            if (anyNum) {
                num = parseFloat(anyNum[0]);
                isFloat = (anyNum[0].indexOf('.') !== -1);
                remaining = cleaned.replace(anyNum[0], '').trim();
                remaining = remaining.replace(LEAD_SEP_RE, '');
                remaining = remaining.replace(PREFIX_CLEAN_RE, '').trim();
            }
        }

        if (remaining) {
            var extraChapterMatch = remaining.match(EXTRA_CHAP_RE);
            if (extraChapterMatch && extraChapterMatch.index === 0) {
                var extraSuffix = extraChapterMatch[1];
                var restAfterExtra = remaining.substring(extraChapterMatch[0].length).trim();
                if (!startsWithExcludedWord(restAfterExtra, extraSuffix)) {
                    remaining = (remaining.length === extraChapterMatch[0].length) ? '' : restAfterExtra;
                }
            }
        }

        if (num !== null && !isNaN(num)) {
            var numStr = (isFloat && num % 1 !== 0) ? num.toString().replace(/\.0+$/, '') : Math.floor(num).toString();
            var result = DI_CHAR + numStr + suffix;
            if (remaining) {
                remaining = remaining.replace(SEP_WS_TAIL_RE, '');
                var onlySuffix2       = ONLY_SUFFIXES_RE.test(remaining);
                var onlyPunctuation2  = ONLY_PUNCT_RE.test(remaining);
                var onlyPrefixSymbol2 = PREFIX_CLEAN_RE.test(remaining);
                if (!onlySuffix2 && !onlyPunctuation2 && !onlyPrefixSymbol2 && remaining !== '') result += ' ' + remaining;
            }
            return result;
        }

        return input;
    }

    if (!title || typeof title !== 'string') return title;
    var original = title;
    var str = title.trim();
    if (str === '') return original;

    str = stripLeadingBracketWrapper(str, defaultSuffix);
    if (str === '') return original;

    if (stripSuffix) {
        var match = str.match(U.getStripRe(stripSuffix));
        if (match) {
            var remaining = str.substring(match[0].length).trim();
            if (remaining !== '') return convertTitle(remaining);
            else return UNTITLED_PLACEHOLDER;
        }
    }

    return convertTitle(str);
}
function fillUntitledChapters(chapters) {
    const { java, source, book, cookie, cache } = this;
    if (!chapters || !chapters.length) return chapters;

    var U = CHAPTER_UTILS;

    var SUFFIXES          = U.SUFFIXES;
    var SUBNUM_SEP        = U.SUBNUM_SEP;
    var CHAPTER_SUFFIXES  = U.CHAPTER_SUFFIXES;
    var VOLUME_SUFFIXES   = U.VOLUME_SUFFIXES;
    var RANGE_SEP_CHARS   = U.RANGE_SEP_CHARS;

    var DIGIT_CHAPTER_RE  = U.DIGIT_CHAPTER_RE;
    var CN_CHAPTER_RE     = U.CN_CHAPTER_RE;
    var SPECIAL_TITLE_RE  = U.SPECIAL_TITLE_RE;
    var defaultSuffix     = U.getDefaultSuffix(book && book.type);

    var DI_CHAR                   = U.DI_CHAR;
    var DI_PREFIX_END_RE          = U.DI_PREFIX_END_RE;
    var UNTITLED_PLACEHOLDER      = U.UNTITLED_PLACEHOLDER;
    var DEFAULT_VOLUME_SUFFIX     = U.DEFAULT_VOLUME_SUFFIX;
    var PRE_ANCHOR_PRIMARY        = U.PRE_ANCHOR_PRIMARY;
    var PREFIX_STRIP_RE           = U.PREFIX_STRIP_RE;
    var DI_PREFIX_TEST_RE         = U.DI_PREFIX_TEST_RE;
    var DECIMAL_LEADING_TEST_RE   = U.DECIMAL_LEADING_TEST_RE;
    var TITLE_NON_BODY_PREFIX_RE  = U.TITLE_NON_BODY_PREFIX_RE;

    var isSpecialTitle          = U.isSpecialTitle;
    var isPostAnchorSpecial     = U.isPostAnchorSpecial;
    var isVolumeMarker          = U.isVolumeMarker;
    var isVolumeItem            = U.isVolumeItem;
    var startsWithExcludedWord  = U.startsWithExcludedWord;
    var isSimplePrefix          = U.isSimplePrefix;
    var parseSubNumber          = U.parseSubNumber;
    var subOrderOf              = U.subOrderOf;
    var normalizeSubNumberTitle = U.normalizeSubNumberTitle;
    var normalizeSuffix         = U.normalizeSuffix;
    var POST_ANCHOR_ALIAS_RE    = U.POST_ANCHOR_ALIAS_RE;
    var unifySuffixesByVote     = U.unifySuffixesByVote;
    var normalizeVolumePrefix   = U.normalizeVolumePrefix;
    var normalizeChapterPrefix  = U.normalizeChapterPrefix;
    var rewriteBonusNumTitle    = U.rewriteBonusNumTitle;
    var POST_ANCHOR_WORDS_RE    = U.POST_ANCHOR_WORDS_RE;
    var stripDuplicateOrdinalHead = U.stripDuplicateOrdinalHead;
    var isDuplicateVolHeadOnly  = U.isDuplicateVolHeadOnly;
    var dedupVolumeNumber       = U.dedupVolumeNumber;
    var normalizeVolTitleSimple = U.normalizeVolTitleSimple;
    var stripVolumeHeadFromTitle = U.stripVolumeHeadFromTitle;
    var stripTrailingNotes       = U.stripTrailingNotes;
    var stripLeadingBracketWrapper = U.stripLeadingBracketWrapper;

    var detectDynamicSuffixes      = U.detectDynamicSuffixes;
    var buildExtendedSuffixRegexes = U.buildExtendedSuffixRegexes;
    var DYN_SUFFIX_MIN_COUNT       = U.DYN_SUFFIX_MIN_COUNT;
    var DYN_SUFFIX_MAX_LEN         = U.DYN_SUFFIX_MAX_LEN;

    var CHAPTER_PREFIX_DROP_WORDS = U.CHAPTER_PREFIX_DROP_WORDS;
    var parseNumStr               = U.parseNumStr;

    var CHAP_NO_SUFFIX_RANGE_RE  = U.CHAP_NO_SUFFIX_RANGE_RE;
    var ANY_NUM_RE               = U.ANY_NUM_RE;

    var TRIM_SPACES_RE           = U.TRIM_SPACES_RE;
    var VOL_HEAD_RE              = U.VOL_HEAD_RE;
    var SUB_VOL_PREFIX_RE        = U.SUB_VOL_PREFIX_RE;
    var CHAPTER_MARKER_POS_RE    = U.CHAPTER_MARKER_POS_RE;
    var CHAPTER_MARKER_ANCHOR_RE = U.CHAPTER_MARKER_ANCHOR_RE;

    var _allTitles = [];
    for (var _ti = 0; _ti < chapters.length; _ti++) {
        if (chapters[_ti] && chapters[_ti].title) _allTitles.push(chapters[_ti].title);
    }
    var dynResult = detectDynamicSuffixes(_allTitles, DYN_SUFFIX_MIN_COUNT, DYN_SUFFIX_MAX_LEN);
    var extRegexes = buildExtendedSuffixRegexes(dynResult);

    var COMPACT_SUBNUM_RE_USE = extRegexes ? extRegexes.compactSubnumRE : U.COMPACT_SUBNUM_RE;
    var CHAP_RANGE_RE_USE     = extRegexes ? extRegexes.chapRangeRE    : U.CHAP_RANGE_RE;
    var CHAP_SINGLE_RE_USE    = extRegexes ? extRegexes.chapSingleRE   : U.CHAP_SINGLE_RE;
    var VOL_SINGLE_RE_USE     = extRegexes ? extRegexes.volSingleRE    : U.VOL_SINGLE_RE;

    var integerMainNumSet = (function () {
        var set = {};
        var re = new RegExp(DI_CHAR + '\\s*(\\d+(?:\\.\\d+)?)\\s*[' + CHAPTER_SUFFIXES + VOLUME_SUFFIXES + ']');
        for (var i = 0; i < chapters.length; i++) {
            var t = (chapters[i] && chapters[i].title) || '';
            var m = t.match(re);
            if (m && m[1].indexOf('.') === -1) {
                set[parseInt(m[1], 10)] = true;
            }
        }
        return set;
    })();

    function detectCommonPrefixByChars(items, startIdx, endIdx) {
        if (endIdx - startIdx < 2) return null;
        var titles = [];
        for (var j = startIdx; j < endIdx; j++) {
            if (items[j].isVolumeMarker) continue;
            var t = items[j].title;
            if (!t) continue;
            var tt = t.replace(/[\s\u3000]+/g, '');
            if (TITLE_NON_BODY_PREFIX_RE.test(tt)) continue;
            titles.push(t);
        }
        if (titles.length < 2) return null;

        var prefix = titles[0];
        for (var j = 1; j < titles.length; j++) {
            var t = titles[j];
            var k = 0;
            var limit = Math.min(prefix.length, t.length);
            while (k < limit && prefix.charAt(k) === t.charAt(k)) k++;
            prefix = prefix.substring(0, k);
            if (!prefix) return null;
        }

        var lastWs = -1;
        for (var k = prefix.length - 1; k >= 0; k--) {
            var c = prefix.charAt(k);
            if (c === ' ' || c === '\t' || c === '\u3000') {
                lastWs = k;
                break;
            }
        }
        if (lastWs < 0) return null;

        var cut = prefix.substring(0, lastWs + 1);
        if (cut.trim().length < 2) return null;

        return cut;
    }

    function normalizeVolNames(items) {
        for (var i = 0; i < items.length; i++) {
            var orig = items[i].original;
            if (!orig || !orig.vol) continue;

            var deduped = dedupVolumeNumber(items[i].title);
            if (deduped !== items[i].title) {
                items[i].title = deduped;
                items[i].isVolumeMarker = isVolumeItem(orig) || isVolumeMarker(deduped);
                items[i].isSpecial = isSpecialTitle(deduped);
            }

            var vhm = items[i].title.match(VOL_HEAD_RE);
            if (!vhm) continue;
            var volNum = parseNumStr(vhm[1]);
            if (volNum === null || isNaN(volNum)) continue;

            var subEnd = i + 1;
            while (subEnd < items.length && (!items[subEnd].original || !items[subEnd].original.vol)) {
                subEnd++;
            }
            if (subEnd - i - 1 < 2) continue;

            var rawCommonPrefix = detectCommonPrefixByChars(items, i + 1, subEnd);
            if (!rawCommonPrefix) continue;

            var appendPrefix = rawCommonPrefix.replace(/\s+$/, '');
            appendPrefix = stripDuplicateOrdinalHead(appendPrefix, volNum);

            if (appendPrefix) {
                var volTitle = items[i].title;
                var overlap = 0;
                var maxCheck = Math.min(volTitle.length, appendPrefix.length);
                for (var k = maxCheck; k > 0; k--) {
                    if (volTitle.substring(volTitle.length - k) === appendPrefix.substring(0, k)) {
                        overlap = k;
                        break;
                    }
                }
                var appendPart = appendPrefix.substring(overlap).trim();
                if (appendPart) {
                    items[i].title = items[i].title.replace(/\s+$/, '') + ' ' + appendPart;
                    items[i].isVolumeMarker = isVolumeItem(items[i].original) || isVolumeMarker(items[i].title);
                    items[i].isSpecial = isSpecialTitle(items[i].title);
                }
            }

            for (var j = i + 1; j < subEnd; j++) {
                var tj = items[j].title;
                if (tj.indexOf(rawCommonPrefix) === 0) {
                    var newTj = tj.substring(rawCommonPrefix.length).replace(/^[\s\u3000]+/, '');
                    if (newTj) {
                        items[j].title = newTj;
                        items[j].isVolumeMarker = isVolumeItem(items[j].original) || isVolumeMarker(newTj);
                        items[j].isSpecial = isSpecialTitle(newTj);
                    }
                }
            }
        }
    }

    function parseTitle(title, integerMainNumSet) {
        if (title === UNTITLED_PLACEHOLDER) return null;
        title = stripTrailingNotes(title);
        if (!title) return null;
        title = stripLeadingBracketWrapper(title, defaultSuffix);
        if (!title) return null;
        if (isSpecialTitle(title)) return null;

        for (var dwi = 0; dwi < CHAPTER_PREFIX_DROP_WORDS.length; dwi++) {
            var dw = CHAPTER_PREFIX_DROP_WORDS[dwi];
            if (title.indexOf(dw) === 0) {
                title = title.substring(dw.length);
                if (!DI_PREFIX_TEST_RE.test(title) && DECIMAL_LEADING_TEST_RE.test(title)) {
                    title = DI_CHAR + title;
                }
                break;
            }
        }

        var nsRangeMatch = title.match(CHAP_NO_SUFFIX_RANGE_RE);
        if (nsRangeMatch) {
            var nsStart = parseNumStr(nsRangeMatch[1]);
            var nsEnd   = parseNumStr(nsRangeMatch[2]);
            if (nsStart !== null && nsEnd !== null && nsEnd > nsStart) {
                var nsSuffix     = defaultSuffix;
                var nsNormSuffix = normalizeSuffix(nsSuffix);
                var nsStdTitle   = DI_CHAR + nsStart + '-' + nsEnd + nsSuffix;
                return {
                    type: 'range',
                    isValid: true,
                    isRange: true,
                    isSubNum: false,
                    prefix: DI_CHAR,
                    normPrefix: DI_CHAR,
                    number: nsStart,
                    endNumber: nsEnd,
                    span: nsEnd - nsStart,
                    suffix: nsSuffix,
                    normSuffix: nsNormSuffix,
                    rest: '',
                    key: DI_CHAR + '|' + nsNormSuffix,
                    originalTitle: title,
                    generator: function (newStart, newEnd) {
                        return DI_CHAR + newStart + '-' + newEnd + this.suffix;
                    }.bind({ suffix: nsSuffix }),
                    standardTitle: nsStdTitle,
                    needContextCheck: false,
                    needAdjacentCheck: true,
                    mainNum: null,
                    sub: null,
                    subRest: null,
                    subPos: null
                };
            }
        }

        var compactMatch = title.match(COMPACT_SUBNUM_RE_USE);
        if (compactMatch) {
            var cPrefix = compactMatch[1];
            var cNum1   = parseInt(compactMatch[2], 10);
            var cSep    = compactMatch[3];
            var cNum2   = parseInt(compactMatch[4], 10);
            var cSuffix = compactMatch[5];
            var cRest   = (compactMatch[6] || '').trim();
            if (isSimplePrefix(cPrefix)) {
                var isDash = RANGE_SEP_CHARS.indexOf(cSep) !== -1;
                var isSub = isDash ? (cNum2 <= cNum1) : true;

                if (isSub) {
                    if (SUFFIXES.indexOf(cSuffix) === -1) {
                        isSub = false;
                    }
                }

                if (isSub && SPECIAL_TITLE_RE.test(cRest)) {
                    if (cNum1 >= 1 && cNum1 <= 12 && cNum2 >= 1 && cNum2 <= 31) {
                        isSub = false;
                    }
                }

                if (isSub && (cSep === '.' || cSep === '·')) {
                    if (!integerMainNumSet || !integerMainNumSet[cNum1]) {
                        isSub = false;
                    }
                }

                if (isSub) {
                    var order    = cNum2 / 100;
                    var stdTitle = normalizeSubNumberTitle(String(cNum1), cSuffix, String(cNum2), cRest, 'start');
                    var cNorm    = normalizeSuffix(cSuffix);
                    return {
                        type: 'single',
                        isValid: true,
                        isRange: false,
                        isSubNum: true,
                        prefix: DI_CHAR,
                        normPrefix: DI_CHAR,
                        number: cNum1 + order,
                        endNumber: null,
                        span: null,
                        suffix: cSuffix,
                        normSuffix: cNorm,
                        rest: '',
                        key: DI_CHAR + '|' + cNorm,
                        originalTitle: title,
                        generator: (function (base, suf, ord) {
                            return function (newNum) {
                                return DI_CHAR + Math.floor(newNum) + suf + SUBNUM_SEP + Math.round((newNum - Math.floor(newNum)) * 100);
                            };
                        })(cNum1, cSuffix, order),
                        standardTitle: stdTitle,
                        needContextCheck: false,
                        mainNum: cNum1,
                        sub: String(cNum2),
                        subRest: cRest,
                        subPos: 'start'
                    };
                }
            }
        }

        var rangeMatch = title.match(CHAP_RANGE_RE_USE);
        if (rangeMatch) {
            var prefixR   = rangeMatch[1];
            var startNumR = parseNumStr(rangeMatch[2]);
            var endNumR   = parseNumStr(rangeMatch[3]);
            var suffixR   = rangeMatch[4];
            var restR     = rangeMatch[5];
            if (!startsWithExcludedWord(restR, suffixR) &&
                startNumR !== null && endNumR !== null && endNumR > startNumR) {
                var genR = function (newStart, newEnd) {
                    return this.prefix + newStart + '-' + newEnd + this.suffix;
                }.bind({ prefix: prefixR, suffix: suffixR });
                var rangeNeedAddDi = !DI_PREFIX_END_RE.test(prefixR);
                var rangeStandardTitle = rangeNeedAddDi
                    ? prefixR + DI_CHAR + startNumR + '-' + endNumR + suffixR + restR
                    : prefixR + startNumR + '-' + endNumR + suffixR + restR;
                var rangeNormPrefix    = normalizeChapterPrefix(rangeNeedAddDi ? prefixR + DI_CHAR : prefixR);
                var rangeNormSuffix    = normalizeSuffix(suffixR);
                return {
                    type: 'range',
                    isValid: true,
                    isRange: true,
                    isSubNum: false,
                    prefix: prefixR,
                    normPrefix: rangeNormPrefix,
                    number: startNumR,
                    endNumber: endNumR,
                    span: endNumR - startNumR,
                    suffix: suffixR,
                    normSuffix: rangeNormSuffix,
                    rest: restR,
                    key: rangeNormPrefix + '|' + rangeNormSuffix,
                    originalTitle: title,
                    generator: genR,
                    standardTitle: rangeStandardTitle,
                    needContextCheck: !isSimplePrefix(prefixR),
                    mainNum: null,
                    sub: null,
                    subRest: null,
                    subPos: null
                };
            }
        }

        var match = title.match(CHAP_SINGLE_RE_USE);
        if (match) {
            var prefix1 = match[1];
            var rest1   = match[4];
            var subInfo1 = parseSubNumber(rest1);
            if (subInfo1 && isSimplePrefix(prefix1)) {
                var mainNum1 = parseNumStr(match[2]);
                if (mainNum1 !== null) {
                    var numDisp1 = (mainNum1 % 1 === 0) ? Math.floor(mainNum1).toString() : mainNum1.toString();
                    var standardTitle1 = normalizeSubNumberTitle(numDisp1, match[3], subInfo1.sub, subInfo1.restAfter, subInfo1.pos);
                    var totalNum1 = mainNum1 + subOrderOf(subInfo1.sub);
                    var suffix1   = match[3];
                    var normSuf1  = normalizeSuffix(suffix1);
                    return {
                        type: 'single',
                        isValid: true,
                        isRange: false,
                        isSubNum: true,
                        prefix: DI_CHAR,
                        normPrefix: DI_CHAR,
                        number: totalNum1,
                        endNumber: null,
                        span: null,
                        suffix: suffix1,
                        normSuffix: normSuf1,
                        rest: '',
                        key: DI_CHAR + '|' + normSuf1,
                        originalTitle: title,
                        generator: (function (suf) {
                            return function (newNum) {
                                return DI_CHAR + newNum + suf;
                            };
                        })(suffix1),
                        standardTitle: standardTitle1,
                        needContextCheck: false,
                        mainNum: mainNum1,
                        sub: subInfo1.sub,
                        subRest: subInfo1.restAfter,
                        subPos: subInfo1.pos
                    };
                }
            }
            if (!startsWithExcludedWord(rest1, match[3])) {
                var m1 = makeSingleMatch(match, title, false);
                if (m1) return m1;
            }
        }

        var volMatch = title.match(VOL_SINGLE_RE_USE);
        if (volMatch) {
            var prefixV = volMatch[1];
            var restV   = volMatch[4];
            var subInfoV = parseSubNumber(restV);
            if (subInfoV) {
                var mainNumV = parseNumStr(volMatch[2]);
                if (mainNumV !== null) {
                    var suffixV   = volMatch[3];
                    var normSufV  = normalizeSuffix(suffixV);
                    var normPreV  = normalizeVolumePrefix(prefixV);
                    return {
                        type: 'single',
                        isValid: true,
                        isRange: false,
                        isSubNum: true,
                        prefix: prefixV,
                        normPrefix: normPreV,
                        number: mainNumV + subOrderOf(subInfoV.sub),
                        endNumber: null,
                        span: null,
                        suffix: suffixV,
                        normSuffix: normSufV,
                        rest: '',
                        key: normPreV + '|' + normSufV,
                        originalTitle: title,
                        generator: (function (pre, suf) {
                            return function (newNum) {
                                return pre + newNum + suf;
                            };
                        })(prefixV, suffixV),
                        standardTitle: title,
                        needContextCheck: false,
                        mainNum: mainNumV,
                        sub: subInfoV.sub,
                        subRest: subInfoV.restAfter,
                        subPos: subInfoV.pos
                    };
                }
            }
            if (!startsWithExcludedWord(volMatch[4], volMatch[3])) {
                var m2 = makeSingleMatch(volMatch, title, true);
                if (m2) return m2;
            }
        }

        var numMatch = title.match(ANY_NUM_RE);
        if (numMatch) {
            var rawNumber = parseFloat(numMatch[1]);
            var numStr    = numMatch[1];
            var numIndex  = title.indexOf(numStr);
            var restPart  = title.substring(numIndex + numStr.length).trim();
            return {
                type: 'numeric',
                isValid: false,
                isRange: false,
                isSubNum: false,
                prefix: null,
                normPrefix: null,
                number: rawNumber,
                endNumber: null,
                span: null,
                suffix: null,
                normSuffix: null,
                rest: restPart,
                key: null,
                originalTitle: title,
                generator: null,
                standardTitle: null,
                needContextCheck: false,
                mainNum: null,
                sub: null,
                subRest: null,
                subPos: null
            };
        }

        return null;
    }

    var _parseTitleCache = Object.create(null);
    function parseTitleCached(title) {
        var v = _parseTitleCache[title];
        if (v !== undefined) return v;
        v = parseTitle(title, integerMainNumSet);
        _parseTitleCache[title] = v;
        return v;
    }

    function makeSingleMatch(match, title, isVolume) {
        var prefix = match[1];

        if (PREFIX_STRIP_RE.test(prefix)) {
            prefix = prefix.replace(PREFIX_STRIP_RE, '');
        }

        var number = parseNumStr(match[2]);
        if (number === null) return null;
        var suffix = match[3];
        var rest   = match[4];

        if (PREFIX_STRIP_RE.test(rest)) {
            rest = ' ' + rest.replace(PREFIX_STRIP_RE, '');
        }

        var needAddDi = !DI_PREFIX_END_RE.test(prefix);
        var generator;
        if (needAddDi) {
            generator = function (newNum) {
                var numStr = (newNum % 1 === 0) ? Math.floor(newNum).toString() : newNum.toString();
                return this.prefix + DI_CHAR + numStr + this.suffix;
            }.bind({ prefix: prefix, suffix: suffix });
        } else {
            generator = function (newNum) {
                var numStr = (newNum % 1 === 0) ? Math.floor(newNum).toString() : newNum.toString();
                return this.prefix + numStr + this.suffix;
            }.bind({ prefix: prefix, suffix: suffix });
        }
        var numDisplay    = (number % 1 === 0) ? Math.floor(number).toString() : number.toString();
        var standardTitle = needAddDi
            ? (prefix + DI_CHAR + numDisplay + suffix + rest)
            : (prefix + numDisplay + suffix + rest);
        var normPrefix = isVolume ? normalizeVolumePrefix(prefix) : normalizeChapterPrefix(prefix);
        var normSuffix = normalizeSuffix(suffix);
        return {
            type: 'single',
            isValid: true,
            isRange: false,
            isSubNum: false,
            prefix: prefix,
            normPrefix: normPrefix,
            number: number,
            endNumber: null,
            span: null,
            suffix: suffix,
            normSuffix: normSuffix,
            rest: rest,
            key: normPrefix + '|' + normSuffix,
            originalTitle: title,
            generator: generator,
            standardTitle: standardTitle,
            needContextCheck: false,
            mainNum: null,
            sub: null,
            subRest: null,
            subPos: null
        };
    }

    function makeNormalTitle(prefix, suffix, num, needAddDi) {
        var numStr = (num % 1 === 0) ? Math.floor(num).toString() : num.toString();
        return needAddDi ? (prefix + DI_CHAR + numStr + suffix) : (prefix + numStr + suffix);
    }

    function convertNumericToSingle(item, num, rest, prefix, suffix, needAddDi) {
        var generator = function (newNum) {
            var numStr = (newNum % 1 === 0) ? Math.floor(newNum).toString() : newNum.toString();
            return (needAddDi ? DI_CHAR : '') + numStr + suffix;
        };
        var standardTitle = (prefix || '') + (needAddDi ? DI_CHAR : '') + num + suffix;
        if (rest) standardTitle += ' ' + rest;
        var normSuffix = normalizeSuffix(suffix);
        return {
            type: 'single',
            isValid: true,
            isRange: false,
            isSubNum: false,
            prefix: prefix || '',
            normPrefix: prefix || '',
            number: num,
            endNumber: null,
            span: null,
            suffix: suffix,
            normSuffix: normSuffix,
            rest: rest,
            key: (prefix || '') + '|' + normSuffix,
            originalTitle: item.title,
            generator: generator,
            standardTitle: standardTitle,
            needContextCheck: false,
            mainNum: null,
            sub: null,
            subRest: null,
            subPos: null
        };
    }

    function collectAnchors(items) {
        var rawAnchors = [];
        for (var i = 0; i < items.length; i++) {
            if (items[i].isValid) rawAnchors.push({ idx: i, parsed: items[i].parsed });
        }

        var anchors = [];
        for (var i = 0; i < rawAnchors.length; i++) {
            var a = rawAnchors[i];

            if (a.parsed.needAdjacentCheck) {
                var adjPrevEnd = null, adjNextStart = null;
                if (i > 0) {
                    var pa0 = rawAnchors[i - 1];
                    adjPrevEnd = pa0.parsed.isRange ? pa0.parsed.endNumber : pa0.parsed.number;
                }
                if (i < rawAnchors.length - 1) {
                    var na0 = rawAnchors[i + 1];
                    adjNextStart = na0.parsed.number;
                }
                var adjRs = a.parsed.number, adjRe = a.parsed.endNumber;
                var adjOk = false;
                if (adjPrevEnd === null && adjNextStart === null) adjOk = true;
                if (adjPrevEnd !== null && Math.abs(adjPrevEnd + 1 - adjRs) < 0.001) adjOk = true;
                if (adjNextStart !== null && Math.abs(adjNextStart - (adjRe + 1)) < 0.001) adjOk = true;

                if (!adjOk) {
                    var adjRsStr = String(Math.floor(adjRs));
                    var adjReStr = String(Math.floor(adjRe));
                    var adjNewStd = normalizeSubNumberTitle(adjRsStr, a.parsed.suffix, adjReStr, '', 'start');
                    a.parsed.isRange     = false;
                    a.parsed.isSubNum    = true;
                    a.parsed.number      = adjRs + 0.99;
                    a.parsed.endNumber   = null;
                    a.parsed.span        = null;
                    a.parsed.mainNum     = adjRs;
                    a.parsed.sub         = adjReStr;
                    a.parsed.subRest     = '';
                    a.parsed.subPos      = 'start';
                    a.parsed.key         = DI_CHAR + '|' + a.parsed.normSuffix;
                    a.parsed.standardTitle = adjNewStd;
                    a.parsed.generator   = (function (suf) {
                        return function (n) { return DI_CHAR + n + suf; };
                    })(a.parsed.suffix);
                }
            }

            if (a.parsed.needContextCheck) {
                var prevEnd = null, nextStart = null;
                for (var j = i - 1; j >= 0; j--) {
                    var pa = rawAnchors[j];
                    if (!pa.parsed.needContextCheck) {
                        prevEnd = pa.parsed.isRange ? pa.parsed.endNumber : pa.parsed.number;
                        break;
                    }
                }
                for (var j = i + 1; j < rawAnchors.length; j++) {
                    var na = rawAnchors[j];
                    if (!na.parsed.needContextCheck) {
                        nextStart = na.parsed.isRange ? na.parsed.endNumber : na.parsed.number;
                        break;
                    }
                }
                var rs = a.parsed.number, re = a.parsed.endNumber;
                var ok = true;
                if (prevEnd !== null && rs <= prevEnd) ok = false;
                if (nextStart !== null && re >= nextStart) ok = false;
                if (!ok) {
                    items[a.idx].isValid   = false;
                    items[a.idx].isNumeric = false;
                    items[a.idx].parsed    = null;
                    continue;
                }
            }
            anchors.push(a);
        }
        return anchors;
    }

    function isNumericValidInContextFast(items, idx, prevIdx, nextIdx) {
        var currentNum = items[idx].parsed.number;
        if (prevIdx === null && nextIdx === null) {
            return true;
        }
        if (prevIdx !== null && nextIdx === null) {
            var prevNum = items[prevIdx].parsed.isRange ? items[prevIdx].parsed.endNumber : items[prevIdx].parsed.number;
            return Math.abs(currentNum - (prevNum + 1)) < 0.001;
        }
        if (prevIdx === null && nextIdx !== null) {
            var nextNum = items[nextIdx].parsed.isRange ? items[nextIdx].parsed.endNumber : items[nextIdx].parsed.number;
            return Math.abs(currentNum - (nextNum - 1)) < 0.001;
        }
        if (prevIdx !== null && nextIdx !== null) {
            var prevNum2 = items[prevIdx].parsed.isRange ? items[prevIdx].parsed.endNumber : items[prevIdx].parsed.number;
            var nextNum2 = items[nextIdx].parsed.isRange ? items[nextIdx].parsed.endNumber : items[nextIdx].parsed.number;
            return Math.abs(currentNum - (prevNum2 + 1)) < 0.001 &&
                   Math.abs(currentNum - (nextNum2 - 1)) < 0.001;
        }
        return false;
    }

    function buildNeighborArrays(items) {
        var n = items.length;
        var prev = new Array(n);
        var next = new Array(n);
        var last = null;
        for (var i = 0; i < n; i++) {
            prev[i] = last;
            if (items[i].isVolumeMarker) {
                last = null;
            } else if (items[i].isValid) {
                last = i;
            }
        }
        last = null;
        for (var i = n - 1; i >= 0; i--) {
            next[i] = last;
            if (items[i].isVolumeMarker) {
                last = null;
            } else if (items[i].isValid) {
                last = i;
            }
        }
        return { prev: prev, next: next };
    }

    function updateNeighborAfterValid(items, nb, idx) {
        var n = items.length;
        var k;

        for (k = idx + 1; k < n; k++) {
            if (items[k].isVolumeMarker) break;
            nb.prev[k] = idx;
            if (items[k].isValid) break;
        }

        for (k = idx - 1; k >= 0; k--) {
            if (items[k].isVolumeMarker) break;
            nb.next[k] = idx;
            if (items[k].isValid) break;
        }
    }

    function applySeqPrefix(items, frontIndices) {
        if (frontIndices.length !== 1) return;
        var idx = frontIndices[0];
        var title = items[idx].title;
        if (isSpecialTitle(title)) return;
        var suffixPart = items[idx].isPlaceholder
            ? items[idx].placeholderSuffix
            : (' ' + title);
        items[idx].title = PRE_ANCHOR_PRIMARY + suffixPart;
    }

    function processItems(items, shouldFill, skipContinuous) {
        for (var i = 0; i < items.length; i++) {
            items[i].parsed    = parseTitleCached(items[i].title);
            items[i].isValid   = !!(items[i].parsed && items[i].parsed.isValid);
            items[i].isNumeric = !!(items[i].parsed && items[i].parsed.type === 'numeric');

            if (items[i].isVolumeMarker || items[i].isSpecial) {
                items[i].isValid   = false;
                items[i].isNumeric = false;
                items[i].parsed    = null;
            }
        }

        var anchors = collectAnchors(items);

        var numericIndices = [];
        for (var i = 0; i < items.length; i++) {
            if (items[i].isNumeric) numericIndices.push(i);
        }
        if (numericIndices.length > 0) {
            var nb = buildNeighborArrays(items);
            for (var nii = 0; nii < numericIndices.length; nii++) {
                var idx = numericIndices[nii];
                var prevIdx = nb.prev[idx];
                var nextIdx = nb.next[idx];
                if (isNumericValidInContextFast(items, idx, prevIdx, nextIdx)) {
                    var num  = items[idx].parsed.number;
                    var rest = items[idx].parsed.rest;
                    items[idx].parsed    = convertNumericToSingle(items[idx], num, rest, '', defaultSuffix, true);
                    items[idx].isValid   = true;
                    items[idx].isNumeric = false;
                    updateNeighborAfterValid(items, nb, idx);
                } else {
                    items[idx].isValid   = false;
                    items[idx].isNumeric = false;
                    items[idx].parsed    = null;
                }
            }
        }

        anchors = collectAnchors(items);

        if (anchors.length === 0) {
            var cur = 1;
            for (var i = 0; i < items.length; i++) {
                if (shouldFill(items[i], i)) {
                    var t1 = DI_CHAR + cur + defaultSuffix;
                    if (items[i].isPlaceholder) t1 += items[i].placeholderSuffix;
                    else t1 += ' ' + items[i].title;
                    items[i].title = t1;
                    cur++;
                }
            }
            return;
        }

        for (var i = 0; i < anchors.length; i++) {
            var anchor = anchors[i];
            if (anchor.parsed.standardTitle && anchor.parsed.standardTitle !== anchor.parsed.originalTitle) {
                items[anchor.idx].title  = anchor.parsed.standardTitle;
                items[anchor.idx].parsed = parseTitle(items[anchor.idx].title, integerMainNumSet);
            }
        }

        anchors = collectAnchors(items);
        if (anchors.length === 0) return;

        var first = anchors[0];
        if (first.idx > 0) {
            var firstParsed = first.parsed;
            var fixedCount  = 0;
            if (!skipContinuous) {
                for (var i = 0; i < first.idx; i++) {
                    if (items[i].isVolumeMarker) break;
                    if (!items[i].isPlaceholder && !items[i].isValid) fixedCount++;
                    else break;
                }
            }
            var frontIndices = [];
            for (var i = 0; i < first.idx; i++) {
                if (items[i].isVolumeMarker || items[i].isSpecial) continue;
                if (shouldFill(items[i], i)) frontIndices.push(i);
            }
            var count = frontIndices.length;
            if (count > 0) {
                var firstStartNum = firstParsed.number;
                var startSeq = fixedCount + 1;
                if (firstStartNum === 1) {
                    applySeqPrefix(items, frontIndices);
                } else {
                    var totalNeeded = firstStartNum - 1 - fixedCount;
                    if (totalNeeded <= 0) {
                        applySeqPrefix(items, frontIndices);
                    } else if (count >= totalNeeded) {
                        var curNum = startSeq;
                        for (var j = 0; j < count; j++) {
                            var idx = frontIndices[j];
                            var title;
                            if (firstParsed.isRange) {
                                var needAddDi = !DI_PREFIX_END_RE.test(firstParsed.prefix);
                                title = makeNormalTitle(firstParsed.prefix, firstParsed.suffix, curNum, needAddDi);
                            } else {
                                title = firstParsed.generator(curNum);
                            }
                            if (items[idx].isPlaceholder) title += items[idx].placeholderSuffix;
                            else title += ' ' + items[idx].title;
                            items[idx].title = title;
                            curNum++;
                        }
                    } else {
                        var curNum = startSeq;
                        for (var j = 0; j < count - 1; j++) {
                            var idx = frontIndices[j];
                            var title;
                            if (firstParsed.isRange) {
                                var needAddDi = !DI_PREFIX_END_RE.test(firstParsed.prefix);
                                title = makeNormalTitle(firstParsed.prefix, firstParsed.suffix, curNum, needAddDi);
                            } else {
                                title = firstParsed.generator(curNum);
                            }
                            if (items[idx].isPlaceholder) title += items[idx].placeholderSuffix;
                            else title += ' ' + items[idx].title;
                            items[idx].title = title;
                            curNum++;
                        }
                        var rangeStart = curNum;
                        var rangeEnd   = firstStartNum - 1;
                        var lastIdx    = frontIndices[count - 1];
                        var rangeTitle;
                        if (firstParsed.isRange) {
                            rangeTitle = firstParsed.prefix + rangeStart + '-' + rangeEnd + firstParsed.suffix;
                        } else {
                            var needAddDi2 = !DI_PREFIX_END_RE.test(firstParsed.prefix);
                            if (needAddDi2) rangeTitle = firstParsed.prefix + DI_CHAR + rangeStart + '-' + rangeEnd + firstParsed.suffix;
                            else rangeTitle = firstParsed.prefix + rangeStart + '-' + rangeEnd + firstParsed.suffix;
                        }
                        if (items[lastIdx].isPlaceholder) rangeTitle += items[lastIdx].placeholderSuffix;
                        else rangeTitle += ' ' + items[lastIdx].title;
                        items[lastIdx].title = rangeTitle;
                    }
                }
            }
        }

        for (var k = 0; k < anchors.length - 1; k++) {
            var left  = anchors[k];
            var right = anchors[k + 1];
            var leftParsed  = left.parsed, rightParsed = right.parsed;
            var leftIdx     = left.idx,    rightIdx    = right.idx;
            var leftEndNum  = leftParsed.isRange ? leftParsed.endNumber : leftParsed.number;
            var rightNum    = rightParsed.number;
            var rightStart  = rightNum;

            var boundaryIdx = -1;
            for (var i = leftIdx + 1; i < rightIdx; i++) {
                if (items[i].isVolumeMarker || items[i].isSpecial) { boundaryIdx = i; break; }
            }

            var midIndices = [];
            for (var i = leftIdx + 1; i < rightIdx; i++) {
                if (boundaryIdx >= 0 && i >= boundaryIdx) break;
                if (shouldFill(items[i], i)) midIndices.push(i);
            }
            var count = midIndices.length;
            if (count === 0) continue;

            var normLeftSuffix  = leftParsed.normSuffix;
            var normRightSuffix = rightParsed.normSuffix;

            var shouldSkip = false;
            if (skipContinuous) {
                var compat = false;
                if (leftParsed.isRange === rightParsed.isRange) {
                    if (leftParsed.isRange) {
                        if (leftParsed.span === rightParsed.span && leftParsed.prefix === rightParsed.prefix && normLeftSuffix === normRightSuffix) compat = true;
                    } else {
                        if (leftParsed.prefix === rightParsed.prefix && normLeftSuffix === normRightSuffix) compat = true;
                    }
                }
                if (compat) {
                    var expectedCount = rightNum - leftParsed.number - 1;
                    if (Math.abs(count - expectedCount) >= 0.001) shouldSkip = true;
                }
            }
            if (shouldSkip) continue;

            var compatible = false;
            if (leftParsed.isRange === rightParsed.isRange) {
                if (leftParsed.isRange) {
                    if (leftParsed.span === rightParsed.span && leftParsed.prefix === rightParsed.prefix && normLeftSuffix === normRightSuffix) compatible = true;
                } else {
                    if (leftParsed.prefix === rightParsed.prefix && normLeftSuffix === normRightSuffix) compatible = true;
                }
            }

            if (compatible) {
                if (leftParsed.isRange) {
                    var span     = leftParsed.span;
                    var curStart = leftParsed.endNumber + 1;
                    for (var j = 0; j < count; j++) {
                        var newStart = curStart + j * (span + 1);
                        var newEnd   = newStart + span;
                        if (newStart >= rightParsed.number) break;
                        var t  = leftParsed.generator(newStart, newEnd);
                        var idx2 = midIndices[j];
                        if (items[idx2].isPlaceholder) t += items[idx2].placeholderSuffix;
                        else t += ' ' + items[idx2].title;
                        items[idx2].title = t;
                    }
                } else {
                    var curNum2 = leftEndNum;
                    for (var j = 0; j < count; j++) {
                        curNum2++;
                        if (curNum2 >= rightNum) break;
                        var t2 = leftParsed.generator(curNum2);
                        var idx3 = midIndices[j];
                        if (items[idx3].isPlaceholder) t2 += items[idx3].placeholderSuffix;
                        else t2 += ' ' + items[idx3].title;
                        items[idx3].title = t2;
                    }
                }
            } else {
                var filled = 0;
                if (rightStart > 1) {
                    var maxRightFill   = rightStart - 1;
                    var rightFillCount = Math.min(count, maxRightFill);
                    var curNumRight    = rightStart - 1;
                    for (var j = 0; j < rightFillCount; j++) {
                        var idx4 = midIndices[rightFillCount - 1 - j];
                        var t3;
                        if (rightParsed.isRange) {
                            var sp2 = rightParsed.span;
                            t3 = rightParsed.generator(curNumRight - sp2, curNumRight);
                        } else {
                            t3 = rightParsed.generator(curNumRight);
                        }
                        if (items[idx4].isPlaceholder) t3 += items[idx4].placeholderSuffix;
                        else t3 += ' ' + items[idx4].title;
                        items[idx4].title = t3;
                        curNumRight--;
                    }
                    filled = rightFillCount;
                }
                if (filled < count) {
                    if (leftParsed.isRange) {
                        var sp3 = leftParsed.span;
                        var cs2 = leftParsed.endNumber + 1;
                        for (var j = 0; j < count - filled; j++) {
                            var ns3 = cs2 + j * (sp3 + 1);
                            var ne3 = ns3 + sp3;
                            var t4  = leftParsed.generator(ns3, ne3);
                            var idx5 = midIndices[filled + j];
                            if (items[idx5].isPlaceholder) t4 += items[idx5].placeholderSuffix;
                            else t4 += ' ' + items[idx5].title;
                            items[idx5].title = t4;
                        }
                    } else {
                        var cnl = leftEndNum;
                        for (var j = 0; j < count - filled; j++) {
                            cnl++;
                            var t5 = leftParsed.generator(cnl);
                            var idx6 = midIndices[filled + j];
                            if (items[idx6].isPlaceholder) t5 += items[idx6].placeholderSuffix;
                            else t5 += ' ' + items[idx6].title;
                            items[idx6].title = t5;
                        }
                    }
                }
            }
        }

        var last = anchors[anchors.length - 1];
        if (last.idx < items.length - 1) {
            var lastParsed = last.parsed;
            var tailIndices = [];
            for (var i = last.idx + 1; i < items.length; i++) {
                if (items[i].isVolumeMarker || items[i].isSpecial) break;
                if (shouldFill(items[i], i)) tailIndices.push(i);
            }
            var countTail = tailIndices.length;
            if (countTail > 0) {
                if (lastParsed.isRange) {
                    var sp4 = lastParsed.span;
                    var cs3 = lastParsed.endNumber + 1;
                    for (var j = 0; j < countTail; j++) {
                        var ns4 = cs3 + j * (sp4 + 1);
                        var ne4 = ns4 + sp4;
                        var t6  = lastParsed.generator(ns4, ne4);
                        var idx7 = tailIndices[j];
                        if (items[idx7].isPlaceholder) t6 += items[idx7].placeholderSuffix;
                        else t6 += ' ' + items[idx7].title;
                        items[idx7].title = t6;
                    }
                } else {
                    var cn3 = lastParsed.number;
                    for (var j = 0; j < countTail; j++) {
                        cn3++;
                        var t7 = lastParsed.generator(cn3);
                        var idx8 = tailIndices[j];
                        if (items[idx8].isPlaceholder) t7 += items[idx8].placeholderSuffix;
                        else t7 += ' ' + items[idx8].title;
                        items[idx8].title = t7;
                    }
                }
            }
        }
    }

    var items = [];
    for (var i = 0; i < chapters.length; i++) {
        var item = chapters[i];
        var normalizedTitle = rewriteBonusNumTitle(item.title, defaultSuffix);
        var parsed = parseTitle(normalizedTitle, integerMainNumSet);
        var isPlaceholder = item.title.indexOf(UNTITLED_PLACEHOLDER) === 0;
        var placeholderSuffix = isPlaceholder ? item.title.substring(UNTITLED_PLACEHOLDER.length) : '';
        items.push({
            original: item,
            title: normalizedTitle,
            parsed: parsed,
            isPlaceholder: isPlaceholder,
            isValid: false,
            isNumeric: false,
            placeholderSuffix: placeholderSuffix,
            isVolumeMarker: isVolumeItem(item) || isVolumeMarker(normalizedTitle),
            isSpecial: isSpecialTitle(normalizedTitle),
            isPostAnchor: isPostAnchorSpecial(normalizedTitle)
        });
    }

    for (var i = 0; i < items.length; i++) {
        if (isVolumeItem(items[i].original)) continue;
        var stripped = stripVolumeHeadFromTitle(items[i].title);
        if (stripped !== items[i].title) {
            items[i].title = stripped;
            items[i].isVolumeMarker = isVolumeItem(items[i].original) || isVolumeMarker(stripped);
            items[i].isSpecial = isSpecialTitle(stripped);
            items[i].isPostAnchor = isPostAnchorSpecial(stripped);
        }
    }

    normalizeVolNames(items);

    (function validateLetterSubnums() {
        for (var i = 0; i < items.length; i++) {
            var p = items[i].parsed;
            if (!p || !p.isSubNum || !/^[a-zA-Z]$/.test(p.sub)) continue;

            var isValidSeq = false;
            var currentSub = p.sub.toLowerCase();

            for (var j = i - 1; j >= 0 && j >= i - 3; j--) {
                var prevP = items[j].parsed;
                if (prevP && prevP.isSubNum && /^[a-zA-Z]$/.test(prevP.sub) &&
                    prevP.mainNum === p.mainNum && prevP.normSuffix === p.normSuffix) {
                    var prevSub = prevP.sub.toLowerCase();
                    if (currentSub.charCodeAt(0) - prevSub.charCodeAt(0) === 1 || 
                        currentSub === prevSub) {
                        isValidSeq = true;
                        break;
                    }
                }
            }

            if (!isValidSeq) {
                for (var k = i + 1; k < items.length && k <= i + 3; k++) {
                    var nextP = items[k].parsed;
                    if (nextP && nextP.isSubNum && /^[a-zA-Z]$/.test(nextP.sub) &&
                        nextP.mainNum === p.mainNum && nextP.normSuffix === p.normSuffix) {
                        var nextSub = nextP.sub.toLowerCase();
                        if (nextSub.charCodeAt(0) - currentSub.charCodeAt(0) === 1 ||
                            nextSub === currentSub) {
                            isValidSeq = true;
                            break;
                        }
                    }
                }
            }

            if (!isValidSeq) {
                p.isSubNum = false;
                p.sub = null;
                p.subRest = null;
                p.number = p.mainNum;

                var prefix = p.prefix || '';
                if (!DI_PREFIX_END_RE.test(prefix)) prefix += DI_CHAR;

                var origTitle = items[i].title;
                var numStr = String(p.mainNum);
                var idx = origTitle.indexOf(numStr);
                var restStr = "";
                if (idx !== -1) {
                    restStr = origTitle.substring(idx + numStr.length + p.suffix.length).trim();
                }

                p.standardTitle = prefix + numStr + p.suffix;
                if (restStr) {
                    p.standardTitle += ' ' + restStr;
                }
            }
        }
    })();

    (function fillPostAnchorNumbers() {
        var groupNums = {};
        for (var i = 0; i < items.length; i++) {
            var parsed = parseTitleCached(items[i].title);
            if (parsed && parsed.isValid) {
                var key = parsed.normPrefix + '|' + parsed.normSuffix;
                if (!groupNums[key]) groupNums[key] = {};
                var n = parsed.isRange ? parsed.endNumber : parsed.number;
                groupNums[key][n] = true;
            }
        }

        for (var i = 0; i < items.length; i++) {
            if (!items[i].isPostAnchor) continue;
            if (DIGIT_CHAPTER_RE.test(items[i].title)) continue;
            if (CN_CHAPTER_RE.test(items[i].title)) continue;

            var tCheck = items[i].title.replace(/\s+/g, '');
            if (POST_ANCHOR_WORDS_RE.test(tCheck)) continue;

            var prevItem   = null;
            var prevParsed = null;
            for (var j = i - 1; j >= 0; j--) {
                var p = parseTitleCached(items[j].title);
                if (p && p.isValid) {
                    prevItem   = items[j];
                    prevParsed = p;
                    break;
                }
            }
            if (!prevItem) continue;

            var prevKey = prevParsed.normPrefix + '|' + prevParsed.normSuffix;
            var nums    = groupNums[prevKey] || {};
            var maxNum  = 0;
            var maxMainNum = 0;
            for (var k in nums) {
                var v = parseFloat(k);
                if (v > maxNum) maxNum = v;
                var intPart = Math.floor(v);
                if (intPart > maxMainNum) maxMainNum = intPart;
            }
            var newNum = (maxNum > maxMainNum) ? (maxMainNum + 1) : (maxNum + 1);

            var newPrefix = prevParsed.prefix;
            if (!DI_PREFIX_END_RE.test(newPrefix)) newPrefix += DI_CHAR;
            items[i].title = newPrefix + newNum + prevParsed.suffix + ' ' + items[i].title;

            items[i].parsed    = parseTitle(items[i].title, integerMainNumSet);
            items[i].isValid   = !!(items[i].parsed && items[i].parsed.isValid);
            items[i].isNumeric = false;
            items[i].isSpecial = false;

            if (!groupNums[prevKey]) groupNums[prevKey] = {};
            groupNums[prevKey][newNum] = true;
        }
    })();

    processItems(items, function (item) { return item.isPlaceholder && !item.isVolumeMarker && !item.isSpecial; }, false);
    processItems(items, function (item) { return !item.isPlaceholder && !item.isValid && !item.isVolumeMarker && !item.isSpecial; }, true);

    var result = [];
    for (var i = 0; i < items.length; i++) {
        var newItem = {};
        var orig = items[i].original;
        for (var key in orig) {
            if (orig.hasOwnProperty(key)) newItem[key] = orig[key];
        }
        if (isVolumeItem(orig)) {
            var rawVolTitle = items[i].title;
            var normalizedVol = normalizeVolTitleSimple(rawVolTitle);
            var vm = rawVolTitle.match(VOL_HEAD_RE);
            if (vm) {
                var volTail = rawVolTitle.substring(vm[0].length).replace(/^[\s\u3000]+/, '');
                newItem.title = volTail ? (normalizedVol + ' ' + volTail) : normalizedVol;
            } else {
                newItem.title = normalizedVol;
            }
        } else {
            newItem.title = items[i].title;
        }
        result.push(newItem);
    }

    var custom = String(book.getVariable("custom").trim());
    if (/y/.test(custom)) {
        result = this.sortChapters(result);
        result = this.sortChapters(result);
    } else {
        unifySuffixesByVote(result, parseTitle, dynResult);
    }

    return result;
}
function sortChapters(chapters) {
    const { java, source, book, cookie, cache } = this;
    if (!chapters || !chapters.length) return chapters;

    var U = CHAPTER_UTILS;

    var SUFFIXES              = U.SUFFIXES;
    var parseNumStr           = U.parseNumStr;
    var isSpecialTitle        = U.isSpecialTitle;
    var isVolumePrefix        = U.isVolumePrefix;
    var isPreAnchorSpecial    = U.isPreAnchorSpecial;
    var isPostAnchorSpecial   = U.isPostAnchorSpecial;
    var startsWithExcludedWord = U.startsWithExcludedWord;
    var isSimplePrefix        = U.isSimplePrefix;
    var parseSubNumber        = U.parseSubNumber;
    var subOrderOf            = U.subOrderOf;
    var VOLUME_SUFFIXES       = U.VOLUME_SUFFIXES;
    var VOLUME_MIN_CHAPTERS   = U.VOLUME_MIN_CHAPTERS;
    var normalizeSuffix       = U.normalizeSuffix;
    var normalizeVolumePrefix = U.normalizeVolumePrefix;
    var normalizeChapterPrefix= U.normalizeChapterPrefix;
    var CHAPTER_PREFIX_DROP_WORDS = U.CHAPTER_PREFIX_DROP_WORDS;
    var POST_ANCHOR_ALIAS_RE      = U.POST_ANCHOR_ALIAS_RE;
    var unifySuffixesByVote       = U.unifySuffixesByVote;
    var isVolTrue                 = U.isVolumeItem;
    var stripTrailingNotes        = U.stripTrailingNotes;
    var stripLeadingBracketWrapper = U.stripLeadingBracketWrapper;

    var DI_CHAR                 = U.DI_CHAR;
    var DI_PREFIX_END_RE        = U.DI_PREFIX_END_RE;
    var DI_PREFIX_TEST_RE       = U.DI_PREFIX_TEST_RE;
    var DECIMAL_LEADING_TEST_RE = U.DECIMAL_LEADING_TEST_RE;

    var detectDynamicSuffixes      = U.detectDynamicSuffixes;
    var buildExtendedSuffixRegexes = U.buildExtendedSuffixRegexes;
    var DYN_SUFFIX_MIN_COUNT       = U.DYN_SUFFIX_MIN_COUNT;
    var DYN_SUFFIX_MAX_LEN         = U.DYN_SUFFIX_MAX_LEN;

    var CHAP_SUF_CAP_RE = U.CHAP_SUF_CAP_RE;
    var CHAP_SUF_RE     = U.CHAP_SUF_RE;
    var VOL_NUM_ONLY_RE = U.VOL_NUM_ONLY_RE;

    var defaultSuffix = U.getDefaultSuffix(book && book.type);

    var _allTitles = [];
    for (var _ti = 0; _ti < chapters.length; _ti++) {
        if (chapters[_ti] && chapters[_ti].title) _allTitles.push(chapters[_ti].title);
    }
    var dynResult = detectDynamicSuffixes(_allTitles, DYN_SUFFIX_MIN_COUNT, DYN_SUFFIX_MAX_LEN);
    var extRegexes = buildExtendedSuffixRegexes(dynResult);

    var SORT_RANGE_RE_USE  = extRegexes ? extRegexes.sortRangeRE  : U.SORT_RANGE_RE;
    var SORT_SINGLE_RE_USE = extRegexes ? extRegexes.sortSingleRE : U.SORT_SINGLE_RE;

    function parseTitle(title) {
        if (!title || typeof title !== 'string') return { isValid: false };
        title = stripTrailingNotes(title);
        if (!title) return { isValid: false };
        title = stripLeadingBracketWrapper(title, defaultSuffix);
        if (!title) return { isValid: false };
        if (isSpecialTitle(title)) return { isValid: false };

        for (var dwi = 0; dwi < CHAPTER_PREFIX_DROP_WORDS.length; dwi++) {
            var dw = CHAPTER_PREFIX_DROP_WORDS[dwi];
            if (title.indexOf(dw) === 0) {
                title = title.substring(dw.length);
                if (!DI_PREFIX_TEST_RE.test(title) && DECIMAL_LEADING_TEST_RE.test(title)) {
                    title = DI_CHAR + title;
                }
                break;
            }
        }

        var rangeMatch = title.match(SORT_RANGE_RE_USE);
        if (rangeMatch) {
            var prefixR   = rangeMatch[1];
            var startNumR = parseNumStr(rangeMatch[2]);
            var endNumR   = parseNumStr(rangeMatch[3]);
            var suffixR   = rangeMatch[4];
            var normSufR  = normalizeSuffix(suffixR);
            var restR     = rangeMatch[5];
            if (!startsWithExcludedWord(restR, normSufR) &&
                startNumR !== null && endNumR !== null && endNumR > startNumR) {
                var rangeNeedAddDi = !DI_PREFIX_END_RE.test(prefixR);
                var prefixRForNorm = rangeNeedAddDi ? prefixR + DI_CHAR : prefixR;
                var isVolSufR = VOLUME_SUFFIXES.indexOf(suffixR) !== -1;
                var normPrefixR = isVolSufR
                    ? normalizeVolumePrefix(prefixRForNorm)
                    : normalizeChapterPrefix(prefixRForNorm);
                return {
                    type: 'range',
                    isValid: true,
                    isRange: true,
                    isSubNum: false,
                    prefix: prefixRForNorm,
                    normPrefix: normPrefixR,
                    number: startNumR,
                    endNumber: endNumR,
                    span: endNumR - startNumR,
                    suffix: suffixR,
                    normSuffix: normSufR,
                    rest: restR,
                    key: normPrefixR + '|' + normSufR,
                    originalTitle: title,
                    mainNum: null,
                    sub: null,
                    subRest: null,
                    subPos: null
                };
            }
        }

        var match = title.match(SORT_SINGLE_RE_USE);
        if (!match) return { isValid: false };

        var prefix  = match[1];
        var rest    = match[4];
        var rawSuf  = match[3];
        var normSuf = normalizeSuffix(rawSuf);
        var isVolSuf = VOLUME_SUFFIXES.indexOf(rawSuf) !== -1;
        var normPrefix = isVolSuf ? normalizeVolumePrefix(prefix) : normalizeChapterPrefix(prefix);

        var subInfo = parseSubNumber(rest);
        if (subInfo) {
            var mainNum = parseNumStr(match[2]);
            if (mainNum !== null) {
                return {
                    type: 'single',
                    isValid: true,
                    isRange: false,
                    isSubNum: true,
                    prefix: prefix,
                    normPrefix: normPrefix,
                    number: mainNum + subOrderOf(subInfo.sub),
                    endNumber: null,
                    span: null,
                    suffix: rawSuf,
                    normSuffix: normSuf,
                    rest: '',
                    key: normPrefix + '|' + normSuf,
                    originalTitle: title,
                    mainNum: mainNum,
                    sub: subInfo.sub,
                    subRest: subInfo.restAfter,
                    subPos: subInfo.pos
                };
            }
        }

        if (POST_ANCHOR_ALIAS_RE.test(rest)) {
            var mainNum2 = parseNumStr(match[2]);
            if (mainNum2 !== null) {
                return {
                    type: 'single',
                    isValid: true,
                    isRange: false,
                    isSubNum: false,
                    prefix: prefix,
                    normPrefix: normPrefix,
                    number: mainNum2 + 0.99,
                    endNumber: null,
                    span: null,
                    suffix: rawSuf,
                    normSuffix: normSuf,
                    rest: rest,
                    key: normPrefix + '|' + normSuf,
                    originalTitle: title,
                    mainNum: null,
                    sub: null,
                    subRest: null,
                    subPos: null
                };
            }
        }

        if (startsWithExcludedWord(rest, normSuf)) return { isValid: false };

        var number = parseNumStr(match[2]);
        if (number === null) return { isValid: false };

        return {
            type: 'single',
            isValid: true,
            isRange: false,
            isSubNum: false,
            prefix: prefix,
            normPrefix: normPrefix,
            number: number,
            endNumber: null,
            span: null,
            suffix: rawSuf,
            normSuffix: normSuf,
            rest: rest,
            key: normPrefix + '|' + normSuf,
            originalTitle: title,
            mainNum: null,
            sub: null,
            subRest: null,
            subPos: null
        };
    }

    var _parseTitleCache = Object.create(null);
    function parseTitleCached(title) {
        var v = _parseTitleCache[title];
        if (v !== undefined) return v;
        v = parseTitle(title);
        _parseTitleCache[title] = v;
        return v;
    }

    function sortSegment(segment) {
        if (!segment || segment.length <= 1) return segment.slice();

        var parsedPositions = [];
        for (var i = 0; i < segment.length; i++) {
            var p = parseTitleCached(segment[i].title);
            if (p && p.isValid) {
                parsedPositions.push({ idx: i, key: p.key, normSuffix: p.normSuffix });
            }
        }

        var parsedItems        = [];
        var preAnchorGroupMap  = {};
        var postAnchorMap      = {};
        var tailSpecials       = [];
        var noAnchorSpecials   = [];

        for (var i = 0; i < segment.length; i++) {
            var parsed = parseTitleCached(segment[i].title);
            if (parsed.isValid) {
                parsedItems.push({ original: segment[i], parsed: parsed, origIdx: i });
            } else {
                if (isPreAnchorSpecial(segment[i].title)) {
                    var nextKey = null;
                    for (var k = 0; k < parsedPositions.length; k++) {
                        if (parsedPositions[k].idx > i) { nextKey = parsedPositions[k].key; break; }
                    }
                    if (nextKey !== null) {
                        if (!preAnchorGroupMap[nextKey]) preAnchorGroupMap[nextKey] = [];
                        preAnchorGroupMap[nextKey].push(segment[i]);
                    } else {
                        noAnchorSpecials.push(segment[i]);
                    }
                } else if (isPostAnchorSpecial(segment[i].title)) {
                    tailSpecials.push(segment[i]);
                } else {
                    var prevIdx = null;
                    var prevVolIdx = null;
                    for (var k = parsedPositions.length - 1; k >= 0; k--) {
                        if (parsedPositions[k].idx >= i) continue;
                        if (VOLUME_SUFFIXES.indexOf(parsedPositions[k].normSuffix) !== -1) {
                            if (prevVolIdx === null) prevVolIdx = parsedPositions[k].idx;
                            continue;
                        }
                        prevIdx = parsedPositions[k].idx;
                        break;
                    }
                    if (prevIdx === null && prevVolIdx !== null) {
                        prevIdx = prevVolIdx;
                    }
                    if (prevIdx !== null) {
                        if (!postAnchorMap[prevIdx]) postAnchorMap[prevIdx] = [];
                        postAnchorMap[prevIdx].push(segment[i]);
                    } else {
                        noAnchorSpecials.push(segment[i]);
                    }
                }
            }
        }

        if (parsedItems.length <= 1 && noAnchorSpecials.length === 0 && tailSpecials.length === 0) return segment.slice();

        var groups = {};
        var groupOrder = [];
        for (var i = 0; i < parsedItems.length; i++) {
            var key = parsedItems[i].parsed.key;
            if (!groups[key]) {
                groups[key] = [];
                groupOrder.push(key);
            }
            groups[key].push(parsedItems[i]);
        }

        var result = [];

        for (var i = 0; i < noAnchorSpecials.length; i++) {
            result.push(noAnchorSpecials[i]);
        }

        for (var g = 0; g < groupOrder.length; g++) {
            var grp  = groups[groupOrder[g]];
            var gKey = groupOrder[g];

            var preList = preAnchorGroupMap[gKey];
            if (preList) {
                for (var j = 0; j < preList.length; j++) {
                    result.push(preList[j]);
                }
            }

            var orderedItems = grp.slice();
            orderedItems.sort(function (a, b) {
                if (a.parsed.number !== b.parsed.number) {
                    return a.parsed.number - b.parsed.number;
                }
                return a.origIdx - b.origIdx;
            });

            for (var j = 0; j < orderedItems.length; j++) {
                result.push(orderedItems[j].original);
                var anchored = postAnchorMap[orderedItems[j].origIdx];
                if (anchored) {
                    for (var k = 0; k < anchored.length; k++) {
                        result.push(anchored[k]);
                    }
                }
            }
        }

        for (var i = 0; i < tailSpecials.length; i++) {
            result.push(tailSpecials[i]);
        }

        return result;
    }

    function hasContinuousChapters(startIdx, endIdx) {
        var nums = [];
        var stop = (endIdx === -1) ? chapters.length : endIdx;

        for (var j = startIdx + 1; j < stop; j++) {
            var m = chapters[j].title.match(CHAP_SUF_RE);
            if (!m) continue;
            nums.push(parseInt(m[1], 10));
            if (nums.length >= VOLUME_MIN_CHAPTERS) break;
        }

        if (nums.length < VOLUME_MIN_CHAPTERS) return false;

        for (var k = 1; k < nums.length; k++) {
            if (nums[k] !== nums[k - 1] + 1) return false;
        }
        return true;
    }

    function findNaturalVolumeStarts() {
        var starts = [];
        var startSuffixes = [];
        for (var i = 0; i < chapters.length; i++) {
            var m = chapters[i].title.match(CHAP_SUF_CAP_RE);
            if (m && parseInt(m[1], 10) === 1) {
                starts.push(i);
                startSuffixes.push(m[2]);
            }
        }

        if (starts.length < 2) return null;

        var firstSuffix = startSuffixes[0];
        for (var s = 1; s < startSuffixes.length; s++) {
            if (startSuffixes[s] !== firstSuffix) return null;
        }

        for (var s = 0; s < starts.length - 1; s++) {
            var startIdx = starts[s];
            var endIdx   = starts[s + 1];

            var nums = [];
            for (var j = startIdx; j < endIdx; j++) {
                var m2 = chapters[j].title.match(CHAP_SUF_RE);
                if (!m2) continue;
                nums.push(parseInt(m2[1], 10));
            }

            if (nums.length < VOLUME_MIN_CHAPTERS) return null;

            for (var k = 0; k < nums.length; k++) {
                if (nums[k] !== k + 1) return null;
            }
        }

        var lastStartIdx = starts[starts.length - 1];
        var hasAny = false;
        for (var j = lastStartIdx; j < chapters.length; j++) {
            var m3 = chapters[j].title.match(CHAP_SUF_RE);
            if (m3) { hasAny = true; break; }
        }
        if (!hasAny) return null;

        return starts.slice(1);
    }

    var isBoundary     = {};
    var volumeHandled  = false;

    var hasAnyVolTrue = false;
    for (var i = 0; i < chapters.length; i++) {
        if (isVolTrue(chapters[i])) {
            hasAnyVolTrue = true;
            isBoundary[i] = true;
        }
    }
    if (hasAnyVolTrue) {
        volumeHandled = true;
    }

    if (!volumeHandled) {
        var volumeIdxs = [];
        for (var i = 0; i < chapters.length; i++) {
            if (isVolumePrefix(chapters[i].title)) volumeIdxs.push(i);
        }

        if (volumeIdxs.length > 0) {
            var allAreBoundaries = true;
            for (var v = 0; v < volumeIdxs.length - 1; v++) {
                var idx     = volumeIdxs[v];
                var nextIdx = volumeIdxs[v + 1];
                if (!hasContinuousChapters(idx, nextIdx)) {
                    allAreBoundaries = false;
                    break;
                }
            }

            if (allAreBoundaries) {
                for (var v = 0; v < volumeIdxs.length; v++) {
                    isBoundary[volumeIdxs[v]] = true;
                }
                volumeHandled = true;
            }
        }
    }

    if (!volumeHandled) {
        var naturalStarts = findNaturalVolumeStarts();
        if (naturalStarts) {
            for (var i = 0; i < naturalStarts.length; i++) {
                isBoundary[naturalStarts[i]] = true;
            }
        }
    }

    var volumeAppendix = {};
    var skipSet        = {};

    if (!volumeHandled) {
        var volumeNumToIdx = {};
        for (var i = 0; i < chapters.length; i++) {
            if (isSpecialTitle(chapters[i].title)) continue;
            var m = chapters[i].title.match(VOL_NUM_ONLY_RE);
            if (!m) continue;
            var num = parseNumStr(m[1]);
            if (num === null) continue;
            if (volumeNumToIdx[num] === undefined) {
                volumeNumToIdx[num] = i;
            }
        }

        for (var i = 0; i < chapters.length; i++) {
            if (isBoundary[i]) continue;
            if (!isSpecialTitle(chapters[i].title)) continue;
            var m = chapters[i].title.match(VOL_NUM_ONLY_RE);
            if (!m) continue;
            var num = parseNumStr(m[1]);
            if (num === null) continue;
            if (volumeNumToIdx[num] === undefined) continue;
            if (!volumeAppendix[num]) volumeAppendix[num] = [];
            volumeAppendix[num].push(chapters[i]);
            skipSet[i] = true;
        }
    }

    var segments = [];
    var currentSeg = [];
    var appendedVolumeNums = {};

    for (var i = 0; i < chapters.length; i++) {
        if (skipSet[i]) continue;

        var curVolNum = null;
        if (!isSpecialTitle(chapters[i].title)) {
            var m = chapters[i].title.match(VOL_NUM_ONLY_RE);
            if (m) {
                curVolNum = parseNumStr(m[1]);
                if (curVolNum === null || isNaN(curVolNum)) curVolNum = null;
            }
        }

        if (isBoundary[i]) {
            if (currentSeg.length) {
                segments.push(currentSeg);
                currentSeg = [];
            }
            var newSeg = [chapters[i]];
            if (curVolNum !== null && volumeAppendix[curVolNum] && !appendedVolumeNums[curVolNum]) {
                var apps = volumeAppendix[curVolNum];
                for (var k = 0; k < apps.length; k++) {
                    newSeg.push(apps[k]);
                }
                appendedVolumeNums[curVolNum] = true;
            }
            segments.push(newSeg);
        } else {
            currentSeg.push(chapters[i]);
            if (curVolNum !== null && volumeAppendix[curVolNum] && !appendedVolumeNums[curVolNum]) {
                var apps2 = volumeAppendix[curVolNum];
                for (var k = 0; k < apps2.length; k++) {
                    currentSeg.push(apps2[k]);
                }
                appendedVolumeNums[curVolNum] = true;
            }
        }
    }
    if (currentSeg.length) segments.push(currentSeg);

    var result = [];
    for (var s = 0; s < segments.length; s++) {
        var sorted = sortSegment(segments[s]);
        for (var j = 0; j < sorted.length; j++) result.push(sorted[j]);
    }

    unifySuffixesByVote(result, parseTitle, dynResult);

    return result;
}
function Reload(e) {
    const { java, source, cookie, cache } = this;
    var jskey = java.md5Encode16(e);
    var etag = '';
    try {
        if (cache.get('etagtime'+jskey) && Date.now() - cache.get('etagtime'+jskey) < 600000) {
            etag = cache.get('etag'+jskey) || 'noetag';
        } else {
            etag = String(java.head(e,{}).header('etag'));
            cache.put('etagtime'+jskey,Date.now());
        }
    } catch {
        etag = cache.get('etag'+jskey) || 'noetag';
    }
    if (cache.get('etag'+jskey) && !new RegExp(etag).test(cache.get('etag'+jskey))) {
        cache.delete(jskey);
        etag = String(java.head(e,{}).header('etag'));
        cache.put('etag'+jskey,etag);
        cache.put('etagtime'+jskey,Date.now());
    }
    var res = String(java.importScript(e));
    return res;
}