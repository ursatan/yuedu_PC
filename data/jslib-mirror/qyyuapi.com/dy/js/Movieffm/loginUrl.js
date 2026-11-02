var fburl = 'http://qyyuapi.com/x99';
original = {
    'ci0': 0,
    'ci1': 0,
    'ci2': 0,
    'ci3': 0,
    'o': 0,
    'p': 0,
    'q': 0,
    'a': 0,
    'hurl': 'https://www.movieffm.net',
    'url': 'https://www.movieffm.net',
    'urls': [
        'https://www.movieffm.net',
        'https://www.movieffm.net',
        'https://www.99dy.one',
        'https://99dy.one'
    ]
};
try {
    $$$ = JSON.parse(source.getVariable());
    if ($$$ == null) {
        error;
    } else {
        '';
    };
} catch (e) {
    $$$ = original;
    put($$$);
}
x = '⓪①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚';
var cache_api = cache.get(java.md5Encode16('cache_api_' + Get('url'))) ? String(cache.get(java.md5Encode16('cache_api_' + Get('url')))).replace(/User_Activation.*$/,'') : "https://qyyuapi.com/";
var Headers = String(cache.get(java.md5Encode16(Get('url') + "headers")));
var Option = {
    "method": "GET",
    "headers": Headers
};
function test(e) {
    if (e == undefined) {
        return java.log('\n' + JSON.stringify($$$['urls'], null, '\t')) + login('【源站输出提示】' + n(2) + '源站已打印完毕，请到日志查看');
    }
    if (e == 0) {
        deleteCookie(1);
        DeleteJskey(1);
        login('【初始化提示】' + n(2) + '已恢复默认设置');
        return put(original);
    }
    date1 = Date.now();
    html = java.ajax($$$.urls[e]);
    if(html.includes('no-js')){
        cookie.removeCookie(Get('url'));
        java.startBrowserAwait($$$.urls[e],"验证").body();
        date1 = Date.now();
        html = java.ajax($$$.urls[e]);
    }
    if(html.includes('进入主页')){
        let ck = cookie.getCookie($$$.urls[e]);
        cookie.setCookie($$$.urls[e], `${ck}; x-index-auth=authed; path=/`);
        date1 = Date.now();
        html = java.ajax($$$.urls[e] + '/enter');
    }
    date2 = Date.now();
    t = date2 - date1;
    time = t / 1000 + 's';
    c = String(html).indexOf('首');
    logTime = '【' + name(e) + '】\n┋┋\n' + '解析时间：' + time;
    if (c == -1 || t > 5000) {
        return login('【访问失败提示】' + n(2) + '┏┅━┅━┅━┅━┅━┅━┅━┅━┅┓\n┋┋\n' + logTime + '\n┋┋\n♣️源站已失效(可能被墙)♣️\n┋┋\n请更新网址/切换源站/切换网络环境\n┋┋' + '\n┗┅━┅━┅━┅━┅━┅━┅━┅━┅┛');
    } else if (t < 1000) {
        return login('【网络环境优良】' + n(2) + '┏┅━┅━┅━┅━┅━┅━┅━┅━┅┓\n┋┋\n' + logTime + '\n┋┋\n❤️延迟低，推荐使用此站❤️\n┋┋\n网络环境优良，请继续保持状态\n┋┋' + '\n┗┅━┅━┅━┅━┅━┅━┅━┅━┅┛');
    } else if (t >= 1000 && t < 2000) {
        return login('【网络环境一般】' + n(2) + '┏┅━┅━┅━┅━┅━┅━┅━┅━┅┓\n┋┋\n' + logTime + '\n┋┋\n♦️延迟一般，勉强可使用♦️\n┋┋\n请切换其他源站或切换网络环境\n┋┋' + '\n┗┅━┅━┅━┅━┅━┅━┅━┅━┅┛');
    } else if (t >= 2000 && t < 5000) {
        return login('【网络环境堪忧】' + n(2) + '┏┅━┅━┅━┅━┅━┅━┅━┅━┅┓\n┋┋\n' + logTime + '\n┋┋\n♠延迟过高，不建议使用♠\n┋┋\n请切换其他源站或切换网络环境\n┋┋' + '\n┗┅━┅━┅━┅━┅━┅━┅━┅━┅┛');
    }
}
function put(data) {
    return source.setVariable(JSON.stringify(data, null, '\t'));
}
function update() {
    $$$['urls'].splice(original['urls'].length);
    var time = Date.now();
    var html = java.ajax(fburl + '?t=' + time);
    var encodedData = html.match(/encodedData\s?=\s?['"]([^'"]+)['"]/)[1];
    var res = JSON.parse(decodeURIComponent(java.base64Decode(encodedData))).find(item => item.name === "久久电影");
    if (!res) {
        return login('【源站更新提示】' + n(2) + '❌镜像源站更新失败，请使用官方源站❌');
    }
    host = String(res.url).replace(/(.*\/\/[^\/]+).*$/,'$1');
    if (String($$$['urls']).indexOf(host) === -1) {
        java.log('\n✅已添加源站：\n' + host);
        $$$['urls'].push(host);
        put($$$);
    }
    u = res.urls;
    for (i in u) {
        host = String(u[i].url).replace(/(.*\/\/[^\/]+).*$/,'$1');
        if (String($$$['urls']).indexOf(host) === -1) {
            java.log('\n✅已添加源站：\n' + host);
            $$$['urls'].push(host);
            put($$$);
        }
    }
    return login('【源站更新提示】' + n(2) + '源站更新完毕，请到日志查看');
}
function name(e) {
    if (e == undefined) {
        e = 0;
    }
    return x[e] + $$$.urls[e];
}
function login(e) {
    if (e == undefined) {
        return;
    }
    java.longToast(e);
}
function n(e) {
    n = '\n';
    for (m = 1; m < e; m++) {
        n = n + '\n';
    }
    return n;
}
function k(e) {
    k = ' ';
    for (q = 1; q < e; q++) {
        k = k + ' ';
    }
    return k;
}
function l(e) {
    l = '';
    for (o = 1; o < e; o++) {
        l = l + '';
    }
    return l;
}
function look(e) {
    if (e == 0) {
        return login('【查看当前源站】\n\n┏┅━┅━┅━┅━┅━┅━┅━┅━┅┓\n┋┋' + ('\n ' + '📌' + name($$$.ci0)) + '\n┋┋' + ('\n' + '🗺当前地区：' + typeO($$$.o)) + '\n┋┋' + ('\n' + '📚当前排序：' + typeP($$$.p)) + '\n┋┋' + ('\n' + '🌗主题模式：' + typeA($$$.a)) + '\n┋┋' + '\n┗┅━┅━┅━┅━┅━┅━┅━┅━┅┛');
    } else {
        return login('【查看历史接口】\n\n┏┅━┅━┅━┅━┅━┅━┅━┅━┅┓\n┋┋' + ('\n ci1：' + name($$$.ci1)) + '\n┋┋' + ('\n ci2：' + name($$$.ci2)) + '\n┋┋' + ('\n ci3：' + name($$$.ci3)) + '\n┋┋' + '\n┗┅━┅━┅━┅━┅━┅━┅━┅━┅┛');
    }
}
function $(e) {
    if (e == undefined) {
        e = result['序号：'];
        e = e > 0 ? e : '0';
    }
    if (/^ci[123]$/.test(e)) {
        eval('i=$$$.' + e);
    }
    if (/\D|^$/.test(e) || e < 0 || e >= $$$['urls'].length) {
        return login('【源站错误提示】' + n(2) + '已选择的源站无效，请重新选择');
    }
    $$$['url'] = $$$['urls'][e];
    $$$['ci3'] = $$$['ci2'];
    $$$['ci2'] = $$$['ci1'];
    $$$['ci1'] = $$$['ci0'];
    $$$['ci0'] = e;
    put($$$);
    test(e);
}
O = ['全部','大陆','香港','台湾','日本','韩国','泰国','欧美','英国','美国','西班牙','加拿大','印度','海外','其它'];
function typeO(e) {
    if (e == undefined) {
        e = 0;
    }
    return O[e];
}
function o(e) {
    if (o == undefined) {
        o = result.o;
    }
    if (e == $$$.o) {
        return login('【地区切换提示】' + n(2) + '已经选择此地区，无需更换');
    }
    login('【地区切换提示】' + n(2) + '已经切换到[' + typeO(e) + ']地区');
    $$$.o = e;
    return put($$$);
}
P = ['时间','更新','评分','总人气','月人气','周人气','日人气'];
function typeP(e) {
    if (e == undefined) {
        e = 0;
    }
    return P[e];
}
function p(e) {
    if (p == undefined) {
        p = result.p;
    }
    if (e == $$$.p) {
        return login('【排序切换提示】' + n(2) + '已经选择此排序，无需更换');
    }
    login('【排序切换提示】' + n(2) + '已经切换到[' + typeP(e) + ']排序');
    $$$.p = e;
    return put($$$);
}
A = ['日间','夜间'];
function typeA(e) {
    if (e == undefined) {
        e = 0;
    }
    return A[e];
}
function a(e) {
    if (a == undefined) {
        a = result.a;
    }
    if (e == $$$.a) {
        return login('【主题切换提示】' + n(2) + '已经选择此模式，无需更换');
    }
    login('【主题切换提示】' + n(2) + '已经切换到[' + typeA(e) + ']模式');
    $$$.a = e;
    return put($$$);
}
function deleteCookie(e) {
    cookie.removeCookie(source.getKey());
    cookie.removeCookie(Get('url'));
    cache.delete(Get('url') + 'ck');
    if (!e) login('Cookie缓存已清理');
    return;
}
function DeleteJskey(e) {
    var ycurls = [
        'https://qyyuapi.com/dy/js/Movieffm/sortUrl.js',
        'https://qyyuapi.com/dy/js/Movieffm/loginUrl.js',
        'https://qyyuapi.com/dy/js/Movieffm/ruleContent.js',
        'https://qyyuapi.com/dy/file/history.js',
        'https://qyyuapi.com/dy/file/player.js',
        'https://qyyuapi.com/dy/file/player0.css',
        'https://qyyuapi.com/dy/file/player1.css'
    ];
    for (i in ycurls) {
        let yckey = java.md5Encode16(ycurls[i]);
        cache.delete(yckey);
    }
    try {source.refreshJSLib()} catch (e) {}
    if (!e) login('【远程代码同步】' + n(2) + '已经清除远程代码标识\n\n下一次使用将重新同步代码');
    return;
}