package com.github.catvod.crawler;

import java.util.List;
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

    /**
     * `#893a` ★ JVM 方法解析按**完整描述符**匹配：子类 `invokespecial Spider.init`
     * 的描述符是 `(Landroid/content/Context;Ljava/lang/String;)V`——
     * 桩参数写 `Object` ⇒ NoSuchMethodError（被 spider 内部 catch 吞掉 ⇒
     * 「无分类无内容」且日志干净）。桩签名必须与上游 ABI 字节级一致：
     *   init(Context, String) · categoryContent(..., HashMap) · playerContent(..., List)
     */
    public void init(android.content.Context context) { this.context = context; }
    public void init(android.content.Context context, String extend) { this.context = context; this.extend = extend; }

    public String homeContent(boolean filter) { return ""; }
    public String homeVideoContent() { return ""; }
    public String categoryContent(String tid, String pg, boolean filter) { return ""; }
    // ★ 两套签名都要：子类可能 override HashMap 版，但**内部会 super.xxx(List/Map 版)**
    public String categoryContent(String tid, String pg, boolean filter, java.util.HashMap<String, String> extend) { return ""; }
    public String categoryContent(String tid, String pg, boolean filter, java.util.Map<String, String> extend) { return ""; }
    public String detailContent(java.util.ArrayList<String> ids) { return ""; }
    public String detailContent(java.util.List<String> ids) { return ""; }
    public String searchContent(String key, boolean quick) { return ""; }
    public String searchContent(String key, boolean quick, String pg) { return ""; }
    public String playerContent(String flag, String id, java.util.ArrayList<String> vipFlags) { return ""; }
    public String playerContent(String flag, String id, java.util.List<String> vipFlags) { return ""; }
    public String liveContent(String url) { return ""; }
    public Object[] proxy(java.util.HashMap<String, String> params) { return new Object[0]; }
    public boolean manualVideoCheck() { return false; }
    public boolean isVideoFormat(String url) { return false; }
    public String[] getVipFlags() { return new String[0]; }
    public String getDesc() { return ""; }
    /** okhttp3 侧的 DNS 桩：返回系统默认解析（不做 IP 直连） */
    public static Dns safeDns() { return Dns.SYSTEM; }
}
