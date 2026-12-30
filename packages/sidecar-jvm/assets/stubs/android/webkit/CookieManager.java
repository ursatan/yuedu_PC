package android.webkit;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * `#1016` **WebView Cookie 桥**（PC 侧车用）。
 *
 * ## 为什么需要
 * 影视仓（TVBox）登录态是「WebView 登录一次，CookieManager 记住域名 cookie，
 * 之后 spider 用 `CookieManager.getInstance().getCookie(url)` 取出来拼请求头」。
 * 我们是独立 JVM 进程，没有 WebView、也没有系统级 Cookie 存储，
 * 桩返回空串 ⇒ spider 拿到的是「未登录」，B 站这类必须登录的源自然全空。
 *
 * ## 怎么做
 * 不做真正的域名 cookie 罐，只做**按请求播种**：
 * ```
 * SpiderRunner 每请求写 <tmp>/wexcookie-*.tsv   行格式： 主机<TAB>Cookie
 *     ↓ 系统属性 tvbox.webcookie.file 指过去
 * CookieManager.getCookie(url) 读文件，按 url 的主机匹配（`*` 匹配全部）
 * ```
 * 文件是**每个 JVM 进程一个临时文件**（`createTempFile`）：
 * 侧车按 jar 分池、多进程并存，共用一个路径会互相覆盖 ⇒ 串站。
 * 侧车是串行处理请求的，所以「写 → 调 → 下一请求重写」天然是原子的。
 *
 * 读取时按 `路径 + mtime + 长度` 判断是否要重新解析，避免每个请求都读盘。
 */
public final class CookieManager {

    /** 播种文件路径的系统属性名（与 SpiderRunner 约定） */
    public static final String FILE_PROP = "tvbox.webcookie.file";

    private static final CookieManager INSTANCE = new CookieManager();

    /** spider 自己 setCookie 写的值（进程内，按 host）；同一个请求后续 getCookie 能看到 */
    private static final Map<String, String> WRITTEN = new LinkedHashMap<String, String>();

    private static String loadedPath = "";
    private static long loadedStamp = -1L;
    private static long loadedSize = -1L;
    private static final List<String[]> LOADED = new ArrayList<String[]>();
    private static boolean acceptCookie = true;

    private CookieManager() {
    }

    public static CookieManager getInstance() {
        return INSTANCE;
    }

    /**
     * 取该 URL 可用的 cookie 串（`a=1; b=2`）。
     * 没有播种（用户没给这个源配 cookie）时返回空串 —— 与真机「没登录」一致。
     */
    public String getCookie(String url) {
        if (!acceptCookie || url == null) return "";
        String host = hostOf(url);
        Map<String, String> jar = new LinkedHashMap<String, String>();
        synchronized (CookieManager.class) {
            for (String[] entry : entries()) {
                if (!hostMatch(host, entry[0])) continue;
                putPairs(jar, entry[1]);
            }
            for (Map.Entry<String, String> e : WRITTEN.entrySet()) {
                if (!hostMatch(host, e.getKey())) continue;
                putPairs(jar, e.getValue());
            }
        }
        if (jar.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : jar.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey());
            if (!e.getValue().isEmpty()) sb.append('=').append(e.getValue());
        }
        return sb.toString();
    }

    /** API 27+ 的重载（部分 jar 直接调它） */
    public String getCookie(String url, boolean privateBrowsing) {
        return getCookie(url);
    }

    public void setCookie(String url, String value) {
        if (!acceptCookie || url == null || value == null) return;
        String host = hostOf(url);
        synchronized (CookieManager.class) {
            WRITTEN.put(host.isEmpty() ? "*" : host, value);
        }
    }

    public void setCookie(String url, String value, ValueCallback<Boolean> callback) {
        setCookie(url, value);
        if (callback != null) callback.onReceiveValue(Boolean.TRUE);
    }

    public void setAcceptCookie(boolean accept) {
        acceptCookie = accept;
    }

    public boolean acceptCookie() {
        return acceptCookie;
    }

    public void removeAllCookies(ValueCallback<Boolean> callback) {
        synchronized (CookieManager.class) {
            WRITTEN.clear();
            loadedPath = "";
            loadedStamp = -1L;
            loadedSize = -1L;
            LOADED.clear();
        }
        if (callback != null) callback.onReceiveValue(Boolean.TRUE);
    }

    public void removeSessionCookies(ValueCallback<Boolean> callback) {
        // 播种的都是「持久登录 cookie」，没有会话态可清
        if (callback != null) callback.onReceiveValue(Boolean.FALSE);
    }

    /** 旧版 API（jar 里仍有调用） */
    public void removeAllCookie() {
        removeAllCookies(null);
    }

    public void removeSessionCookie() {
        removeSessionCookies(null);
    }

    public void flush() {
        // 无需落盘：真值由服务端配置持有
    }

    /* ------------------------------------------------------------------ */

    /** 播种文件里的条目：`[0]=host`（`*` 为通配）、`[1]=cookie 串` */
    private static List<String[]> entries() {
        String path = System.getProperty(FILE_PROP);
        if (path == null || path.trim().isEmpty()) {
            LOADED.clear();
            loadedPath = "";
            return LOADED;
        }
        File f = new File(path.trim());
        long stamp = f.exists() ? f.lastModified() : -1L;
        long size = f.exists() ? f.length() : -1L;
        if (path.equals(loadedPath) && stamp == loadedStamp && size == loadedSize) return LOADED;
        LOADED.clear();
        loadedPath = path;
        loadedStamp = stamp;
        loadedSize = size;
        if (!f.exists()) return LOADED;
        BufferedReader r = null;
        try {
            r = new BufferedReader(new InputStreamReader(new FileInputStream(f), "UTF-8"));
            String line;
            while ((line = r.readLine()) != null) {
                if (line.isEmpty() || line.charAt(0) == '#') continue;
                int tab = line.indexOf('\t');
                if (tab <= 0) continue;
                String host = line.substring(0, tab).trim().toLowerCase();
                String value = line.substring(tab + 1).trim();
                if (!host.isEmpty() && !value.isEmpty()) LOADED.add(new String[]{host, value});
            }
        } catch (Throwable ignore) {
            // 读不到就当没配置（与真机未登录一致），不要把 spider 拖进异常
        } finally {
            if (r != null) try { r.close(); } catch (Throwable ignore) { /* ignore */ }
        }
        return LOADED;
    }

    /** `*` 通配，或主机相同/是其后缀（`bilibili.com` 覆盖 `www.bilibili.com`） */
    private static boolean hostMatch(String host, String rule) {
        if ("*".equals(rule)) return true;
        if (host == null || host.isEmpty()) return false;
        return host.equals(rule) || host.endsWith("." + rule);
    }

    /** `a=1; b=2` 拆进 map（同名后者覆盖前者） */
    private static void putPairs(Map<String, String> jar, String cookie) {
        if (cookie == null || cookie.isEmpty()) return;
        for (String part : cookie.split(";")) {
            String kv = part.trim();
            if (kv.isEmpty()) continue;
            int eq = kv.indexOf('=');
            String name = eq < 0 ? kv : kv.substring(0, eq).trim();
            String value = eq < 0 ? "" : kv.substring(eq + 1).trim();
            if (name.isEmpty()) continue;
            jar.put(name, value);
        }
    }

    /** 取 url 的主机（`URI` 解析失败时退化成手工剥离 scheme 与路径） */
    private static String hostOf(String url) {
        if (url == null) return "";
        try {
            String h = new URI(url.trim()).getHost();
            if (h != null && !h.isEmpty()) return h.toLowerCase();
        } catch (Throwable ignore) {
            /* 落到手工解析 */
        }
        String s = url.trim();
        int scheme = s.indexOf("://");
        if (scheme > 0) s = s.substring(scheme + 3);
        int slash = s.indexOf('/');
        if (slash >= 0) s = s.substring(0, slash);
        int at = s.lastIndexOf('@');
        if (at >= 0) s = s.substring(at + 1);
        int colon = s.indexOf(':');
        if (colon >= 0) s = s.substring(0, colon);
        return s.toLowerCase();
    }
}
