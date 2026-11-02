var Get_region = `{{get('region',Get('o'))}}`;
var Get_orderby = `{{get('orderby',Get('p'))}}`;
var Get_dtyear = `{{Map('年份：')}}`;
function get(tag,num) {
    var region = [
        '',
        '大陸',
        '香港',
        '台灣',
        '日本',
        '韓國',
        '泰國',
        '歐美',
        '英國',
        '美國',
        '西班牙',
        '加拿大',
        '印度',
        '海外',
        '其它'
    ];
    var orderby = [
        'date',
        'modified',
        'rating',
        'view',
        'month',
        'week',
        'day'
    ];
    var e = eval(tag + '[' + num + ']');
    return e;
}
function Get(e) {
    const { java, source, cookie, cache } = this;
    var Variable = String(source.getVariable()).length > 0 ? source.getVariable() : '{}';
    var get = JSON.parse(Variable);
    return get[e];
}
function Map(e) {
    const { java, source, cookie, cache } = this;
    var infomap = source.getLoginInfoMap();
    var map = (infomap !== null && infomap.get(e)) ? infomap.get(e) : '';
    return String(map);
}
function Skey(e) {
    const { java, source, cookie, cache } = this;
    var infomap = source.getLoginInfoMap();
    var map = (infomap !== null && infomap.get(e) && String(infomap.get(e)).length > 0) ? infomap.get(e) : '秘密';
    return String(map).replace(/\/$/,'');
}
function sleep(milliseconds) {
    var start = Date.now();
    while (Date.now() - start < milliseconds) {
    }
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