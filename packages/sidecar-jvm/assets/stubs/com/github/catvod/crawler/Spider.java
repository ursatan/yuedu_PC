package com.github.catvod.crawler;

import java.util.List;
import java.util.Map;
import okhttp3.Dns;

/**
 * TVBox spider 基类桩（`#891` D-S2）。
 *
 * 只提供 JVM 链接所需的方法签名与字段，不做任何业务。语料 25 个 jar 转换后
 * 23/23 全部卡在 `NoClassDefFoundError: com/github/catvod/crawler/Spider`，
 * 这个桩是解锁整批的第一块砖。
 */
public abstract class Spider {
    public Object context;
    public String extend;

    public void init(Object context) { this.context = context; }
    public void init(Object context, String extend) { this.context = context; this.extend = extend; }

    public String homeContent(boolean filter) { return ""; }
    public String homeVideoContent() { return ""; }
    public String categoryContent(String tid, String pg, boolean filter) { return ""; }
    public String categoryContent(String tid, String pg, boolean filter, Map<String, String> extend) { return ""; }
    public String detailContent(List<String> ids) { return ""; }
    public String searchContent(String key, boolean quick) { return ""; }
    public String searchContent(String key, boolean quick, String extend) { return ""; }
    public String playerContent(String flag, String id, List<String> vipFlags) { return ""; }
    public boolean manualVideoCheck() { return false; }
    public boolean isVideoFormat(String url) { return false; }
    public String[] getVipFlags() { return new String[0]; }
    public String getDesc() { return ""; }
    /** okhttp3 侧的 DNS 桩：返回系统默认解析（不做 IP 直连） */
    public static Dns safeDns() { return Dns.SYSTEM; }
}
