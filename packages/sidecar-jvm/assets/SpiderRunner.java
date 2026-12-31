/*
 * SpiderRunner —— TVBox jar spider 的 PC 侧最小宿主（`D` 阶段 S1）
 *
 * 用法：
 *   java -cp <classes> SpiderRunner --serve <jar1>;<jar2>
 *
 * stdin 每请求一行：
 *   {"id":"1","className":"com.github.catvod.spider.Demo","method":"homeContent","args":[true]}
 * stdout 每响应一行（data 是**JSON 字符串**，物理单行，结果里的换行被转义）：
 *   {"id":"1","ok":true,"data":"{\"class\":[...]}"}
 * 读到 "quit" 行退出。
 *
 * 设计取舍：
 *  - **不引 gson**：S1 只验证「dex2jar 产物能被 JVM 加载 + 行协议能往返」，
 *    自带一个仅支持扁平 JSON 的迷你解析器足够；正式接 gson 放在 S2（随 libs 一起下发）。
 *  - **每请求 new 一个 spider 实例，复用 JVM**：避免跨请求状态串扰，又不反复付启动成本。
 *  - 类名固定 `com.github.catvod.spider.<Xxx>`（对齐上游 DexClassLoader 约定）。
 *  - 方法匹配按名字 + 实参类型兼容（boolean/String/int），不做重载全匹配。
 */
import java.io.*;
import java.lang.reflect.*;
import java.net.*;
import java.util.*;

public class SpiderRunner {
    private static URLClassLoader loader;

    public static void main(String[] args) throws Exception {
        String jars = args.length > 1 ? args[1] : "";
        // `#941` 远程配置预热参数（可选）：缓存文件按 jar 隔离，等待上限有界
        for (int i = 0; i < args.length; i++) {
            if ("--serve".equals(args[i]) && i + 1 < args.length) {
                jars = args[i + 1];
            } else if ("--warm-cache".equals(args[i]) && i + 1 < args.length) {
                warmCacheFile = args[i + 1];
            } else if ("--warm-wait".equals(args[i]) && i + 1 < args.length) {
                try { warmWaitMs = Long.parseLong(args[i + 1]); } catch (Throwable ignore) { /* 保持默认 */ }
            }
        }
        List<URL> urls = new ArrayList<URL>();
        for (String j : jars.split(";")) {
            if (j == null || j.trim().isEmpty()) continue;
            urls.add(new File(j.trim()).toURI().toURL());
        }
        loader = new URLClassLoader(urls.toArray(new URL[0]), SpiderRunner.class.getClassLoader());
        // `#941` 启动即判定是否 guard jar；是则在后台做一次有界 RemoteWexConfig 预热。
        initGlobal();
        loadWarmCache();
        maybeStartWarm();

        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        PrintWriter out = new PrintWriter(new OutputStreamWriter(System.out, "UTF-8"), true);
        String line;
        while ((line = in.readLine()) != null) {
            if ("quit".equals(line.trim())) break;
            String id = "";
            try {
                Map<String, Object> req = Json.parseObject(line);
                id = str(req.get("id"));
                String cls = str(req.get("className"));
                String method = str(req.get("method"));
                String extend = str(req.get("extend"));
                Object[] argv = req.get("args") instanceof List
                        ? ((List<?>) req.get("args")).toArray() : new Object[0];

                // `#891` **全局 Init 必须先于蜘蛛类加载**：TVBox 在 App 启动时就
                // Init.init(context)，蜘蛛的 <clinit>（静态块）会读 Init 的全局状态；
                // 我们此前在方法调用阶段才做全局初始化 ⇒ 静态块读到空值
                // （实测 AppDrama：<clinit> 里 Charset.forName("") 抛 IllegalCharsetNameException）。
                if (!globalInited) initGlobal();
                // `#941` 侧车是长生命周期 JVM：先撤销上一请求播种的 prefs，
                // 避免 A 站的服务器地址/cookie 泄漏给没配置的 B 站。
                clearSeededPrefs();
                // `#903` 网盘 cookie：spider 读的是**外部存储里的文件**（见 seedPanCookies 头注），
                // 必须在 Class.forName/init 之前落盘，否则 init 里读到的还是旧的空文件。
                Object panRaw = req.get("panCookies");
                if (panRaw instanceof java.util.Map) {
                    seedPanCookies((java.util.Map<?, ?>) panRaw);
                }
                // `#1016` WebView cookie 桥：spider 可能在 <clinit>/init 里就调
                // `CookieManager.getInstance().getCookie(url)`，所以同样要在类加载之前播种。
                Object webCookieRaw = req.get("webCookies");
                seedWebCookies(webCookieRaw instanceof java.util.Map ? (java.util.Map<?, ?>) webCookieRaw : null);
                // `#941` 站点配置（Emby/AList/WebDAV/DiyVod 只读 SharedPreferences）。
                // 与 cookie 一样必须在 Class.forName / init 之前播种：spider 的 <clinit>
                // 或 init 里就会读 prefs，晚一步就永远读到默认值。
                Object prefsRaw = req.get("prefs");
                if (prefsRaw instanceof java.util.Map && !((java.util.Map<?, ?>) prefsRaw).isEmpty()) {
                    seedPrefs((java.util.Map<?, ?>) prefsRaw, str(req.get("prefsFile")));
                }
                // `#941` guard 站首用：等一次有界远程配置预热（成功则后续 q() 直接命中缓存）
                waitForWarm();
                Class<?> c = Class.forName(cls, true, loader);
                Method m = findMethod(c, method, argv);
                // `#941` `proxy://` 接管：`ProxyOrigin.proxy(Map)` / `Bili.proxy(Map)` 都是
                // **静态方法**，没有实例态可初始化；给它们 new 实例还会顺带跑 `init()`
                // （实测 Bili.init 在只有 ProxyOrigin 的请求里因 InitOrigin.context 为空而 NPE）。
                boolean isStatic = Modifier.isStatic(m.getModifiers());
                Object inst = isStatic ? null : c.getDeclaredConstructor().newInstance();
                // ★ 真实 TVBox 是 `init(context)` 之后再调 home/category 等方法；
                //   不少 spider 在 init 里缓存 Context 或读配置，不 init 直接调会 NPE
                //   （实测 AliShare：Context.getPackageName() 的空接收者）。
                if (!"init".equals(method) && inst != null) { initGlobal(); initIfPossible(c, inst, extend); }
                Object result = m.invoke(inst, argv);
                // `#941` 代理类方法返回 `Object[]{status, mime, InputStream[, headers]}`，
                // 不能 `String.valueOf` 成 `[Ljava.lang.Object;@…`；转成可回传的信封。
                String data = result instanceof Object[] && isProxyResult((Object[]) result)
                        ? proxyEnvelope((Object[]) result)
                        : result == null ? "" : String.valueOf(result);
                // `#941` 预热失败时不允许把「空列表」当正常结果返回：给明确「该站未配置」提示
                if (data.isEmpty() && warmUnavailable()
                        && ("homeContent".equals(method) || "categoryContent".equals(method) || "detailContent".equals(method))) {
                    out.println("{\"id\":" + Json.quote(id) + ",\"ok\":false,\"data\":"
                            + Json.quote(remoteConfigHint()) + "}");
                    continue;
                }
                out.println("{\"id\":" + Json.quote(id) + ",\"ok\":true,\"data\":" + Json.quote(data) + "}");
            } catch (Throwable t) {
                Throwable cause = (t instanceof InvocationTargetException && t.getCause() != null)
                        ? t.getCause() : t;
                // `SPIDER_DEBUG=1` 时把完整栈打到 stderr（客户端会折叠保留首行），
                // 用于定位「桩返回 null 导致 Gson NPE」这类只看 message 看不出的故障。
                if (System.getenv("SPIDER_DEBUG") != null) cause.printStackTrace();
                String data = exceptionChainOf(cause);
                // `#941` guard 站远程配置预热失败：把「未初始化/相对 URL」翻译成可执行的明确提示
                if (warmUnavailable() && looksLikeRemoteConfigMissing(data)) {
                    data = remoteConfigHint() + " <- " + data;
                }
                out.println("{\"id\":" + Json.quote(id) + ",\"ok\":false,\"data\":"
                        + Json.quote(data) + "}");
            }
        }
    }

    /**
     * `#903` **把网盘 cookie 写成 spider 期待的文件**。
     *
     * 反编译 `CookieLoginDialog` 的静态表得到的真实存储位置：
     * ```
     * w = {baidu=TVBox/baidu.txt, quark=TVBox/quark_cookie.txt, uc=TVBox/uc_cookie.txt}
     * ```
     * App 端扫码登录后由对话框写这些文件，spider 再从文件读。
     * 我们此前只把 cookie 塞进 `ext`（`quarkCookie` 字段）—— spider 不认，
     * 于是「cookie 实测有效、播放却说 Cookie 已失效」。
     *
     * 目录用 `android.os.Environment.getExternalStorageDirectory()`（桩指向 JVM 临时目录，
     * 读写双方看到的是同一个路径）。
     */
    private static final java.util.Map<String, String> PAN_FILES = new java.util.HashMap<String, String>();
    /** `#941` 上一请求播种到 prefs 的键，下一请求前撤销（防止跨站泄漏） */
    private static final java.util.Map<String, java.util.Set<String>> SEEDED_PREFS =
            new java.util.HashMap<String, java.util.Set<String>>();
    static {
        PAN_FILES.put("quark", "quark_cookie.txt");
        PAN_FILES.put("uc", "uc_cookie.txt");
        PAN_FILES.put("baidu", "baidu.txt");
    }

    /**
     * `#906` 夸克/UC 的 cookie 文件是 **JSON**，且是 `{"cookie":"<原始 Cookie 串>"}` 这种**包一层**的形态
     * （实测：给 `{"__pus":"…"}` 这种扁平 map 时，spider 报
     *  `Cannot invoke "JsonElement.getAsString()" because "JsonObject.get(String)" is null`）。
     */
    private static String cookieToJson(String cookie) {
        return "{\"cookie\":\"" + esc(cookie) + "\"}";
    }

    private static String esc(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') sb.append('\\').append(c);
            else if (c == '\n') sb.append("\\n");
            else if (c == '\r') sb.append("\\r");
            else if (c == '\t') sb.append("\\t");
            else sb.append(c);
        }
        return sb.toString();
    }

    private static void seedPanCookies(java.util.Map<?, ?> pan) {
        try {
            // ★ 不能直接 import android.os.Environment：SpiderRunner 是**脱离桩 jar 单独编译**的
            //   （桩在运行时才挂上 classpath），编译期引用会 javac 报「找不到符号」。
            //   反射调桩方法，顺便天然跟桩的路径实现保持一致。
            java.io.File base;
            try {
                Class<?> env = Class.forName("android.os.Environment");
                base = (java.io.File) env.getMethod("getExternalStorageDirectory").invoke(null);
            } catch (Throwable ignore) {
                base = new java.io.File(System.getProperty("java.io.tmpdir"), "tvbox-ext");
            }
            java.io.File dir = new java.io.File(base, "TVBox");
            if (!dir.exists() && !dir.mkdirs()) return;
            // `#941` 同一份 cookie 还要播种到 prefs：`Push`/`merge.i0.l` 的夸克/UC/百度
            // 提供者读的是 `Wex_quark_cookie` / `Wex_ucpan_cookie` / `Wex_baidu_cookie`
            // （`merge.i0.l:255` 直接抛「还没有配置夸克 Cookie」），不认 TVBox/*.txt。
            java.util.Map<String, Object> prefs = new java.util.HashMap<String, Object>();
            for (java.util.Map.Entry<?, ?> e : pan.entrySet()) {
                String file = PAN_FILES.get(String.valueOf(e.getKey()));
                if (file == null) continue;
                String key = String.valueOf(e.getKey());
                String raw = str(e.getValue()).trim();
                if (raw.isEmpty()) continue;
                if ("quark".equals(key)) prefs.put("Wex_quark_cookie", raw);
                else if ("uc".equals(key)) prefs.put("Wex_ucpan_cookie", raw);
                else if ("baidu".equals(key)) prefs.put("Wex_baidu_cookie", raw);
                String v = raw;
                // `#906` 夸克/UC 读的是 **JSON 对象**（实测 Gson 报
                //   `MalformedJsonException ... at line 1 column 14`，正是把 `__itrace_wid=…` 当 JSON 解析），
                // 百度读的是**原始 Cookie 串**（`已加载Cookie…来源：TVBox/baidu.txt` 后整条流程走通）。
                if ("quark".equals(key) || "uc".equals(key)) v = cookieToJson(raw);
                byte[] bytes = v.getBytes("UTF-8");
                java.io.File f = new java.io.File(dir, file);
                // 内容没变就不写（每个请求都落一次盘没必要）
                if (f.exists() && f.length() == bytes.length) continue;
                java.io.FileOutputStream fo = new java.io.FileOutputStream(f);
                try {
                    fo.write(bytes);
                } finally {
                    fo.close();
                }
                if (System.getenv("SPIDER_DEBUG") != null) {
                    System.err.println("[pan-cookie] 写入 " + f.getAbsolutePath() + " （" + bytes.length + " 字节）");
                }
            }
            if (!prefs.isEmpty()) seedPrefs(prefs, "NewWexFnw_preferences");
        } catch (Throwable t) {
            if (System.getenv("SPIDER_DEBUG") != null) t.printStackTrace();
        }
    }

    /** `#1016` 本进程的 WebView cookie 播种文件（每个 JVM 一个，避免多池互相覆盖） */
    private static java.io.File webCookieFile;

    /**
     * `#1016` **把站点登录 cookie 交给 `android.webkit.CookieManager` 桩**。
     *
     * 影视仓的登录态是「WebView 登录 → CookieManager 记域名 cookie → spider 取出来拼头」，
     * 我们没有 WebView，桩默认返回空串 ⇒ B 站这类必须登录的源全空。
     * 这里每请求把当前站点的 cookie 写成 `主机<TAB>Cookie`（缺省 `*`），
     * 桩按 `getCookie(url)` 的主机匹配。传空 = 清空（防止上一站 cookie 泄漏给本站）。
     */
    private static void seedWebCookies(java.util.Map<?, ?> cookies) {
        try {
            if (webCookieFile == null) {
                webCookieFile = java.io.File.createTempFile("wexcookie-", ".tsv");
                webCookieFile.deleteOnExit();
                // 桩按这个属性找文件：桩与 SpiderRunner 是分开编译的两个产物，只能用系统属性约定
                System.setProperty("tvbox.webcookie.file", webCookieFile.getAbsolutePath());
            }
            StringBuilder sb = new StringBuilder();
            if (cookies != null) {
                for (java.util.Map.Entry<?, ?> e : cookies.entrySet()) {
                    String host = str(e.getKey()).trim().toLowerCase();
                    String value = str(e.getValue()).trim();
                    if (host.isEmpty() || value.isEmpty()) continue;
                    sb.append(host).append('\t').append(value.replace('\r', ' ').replace('\n', ' ')).append('\n');
                }
            }
            byte[] bytes = sb.toString().getBytes("UTF-8");
            // 内容没变就不重写（桩按 mtime 判断要不要重读，白写等于让它每次重读）
            if (webCookieFile.length() == bytes.length) {
                byte[] old = new byte[bytes.length];
                java.io.FileInputStream fi = new java.io.FileInputStream(webCookieFile);
                try {
                    int n = 0;
                    while (n < old.length) {
                        int r = fi.read(old, n, old.length - n);
                        if (r <= 0) break;
                        n += r;
                    }
                    if (n == old.length && java.util.Arrays.equals(old, bytes)) return;
                } finally {
                    fi.close();
                }
            }
            java.io.FileOutputStream fo = new java.io.FileOutputStream(webCookieFile);
            try {
                fo.write(bytes);
            } finally {
                fo.close();
            }
            if (System.getenv("SPIDER_DEBUG") != null) {
                System.err.println("[web-cookie] 播种 " + webCookieFile.getAbsolutePath()
                        + " （" + cookies.size() + " 条，" + bytes.length + " 字节）");
            }
        } catch (Throwable t) {
            if (System.getenv("SPIDER_DEBUG") != null) t.printStackTrace();
        }
    }

    /** `#941` 撤销上一请求由 prefs/panCookies 播种的键（保留 App 自身写入的值） */
    private static void clearSeededPrefs() {
        if (SEEDED_PREFS.isEmpty()) return;
        try {
            Class<?> impl = Class.forName("android.content.SharedPreferencesImpl", true, loader);
            java.lang.reflect.Method remove = impl.getMethod("remove", String.class, String.class);
            for (java.util.Map.Entry<String, java.util.Set<String>> e : SEEDED_PREFS.entrySet()) {
                for (String k : e.getValue()) remove.invoke(null, e.getKey(), k);
            }
        } catch (Throwable t) {
            if (System.getenv("SPIDER_DEBUG") != null) t.printStackTrace();
        } finally {
            SEEDED_PREFS.clear();
        }
    }

    /**
     * `#941` 把 `ext.prefs` 播种到 Android SharedPreferences 桩。
     *
     * 反射调用（SpiderRunner 编译期不依赖桩 jar），类型保持 JSON 的 string/number/boolean；
     * 数字由 `SharedPreferencesImpl.seedValue` 收敛成 Integer/Long。
     */
    private static void seedPrefs(java.util.Map<?, ?> prefs, String file) {
        String name = file == null || file.trim().isEmpty() ? "NewWexFnw_preferences" : file.trim();
        try {
            Class<?> impl = Class.forName("android.content.SharedPreferencesImpl", true, loader);
            java.lang.reflect.Method seed = impl.getMethod("seedValue", String.class, String.class, Object.class);
            for (java.util.Map.Entry<?, ?> e : prefs.entrySet()) {
                String k = str(e.getKey()).trim();
                if (k.isEmpty()) continue;
                seed.invoke(null, name, k, e.getValue());
                java.util.Set<String> keys = SEEDED_PREFS.get(name);
                if (keys == null) {
                    keys = new java.util.HashSet<String>();
                    SEEDED_PREFS.put(name, keys);
                }
                keys.add(k);
            }
            if (System.getenv("SPIDER_DEBUG") != null) {
                StringBuilder sb = new StringBuilder();
                for (java.util.Map.Entry<?, ?> e : prefs.entrySet()) {
                    Object v = e.getValue();
                    sb.append(e.getKey()).append('=').append(v instanceof String ? "str(" + ((String) v).length() + ")" : String.valueOf(v)).append("; ");
                }
                System.err.println("[prefs] 播种 " + name + " " + sb);
            }
        } catch (Throwable t) {
            if (System.getenv("SPIDER_DEBUG") != null) t.printStackTrace();
        }
    }

    /** 构造一个 Context 桩实例（优先 Application.instance，其次无参构造）；失败返回 null */
    private static Object makeContext() {
        String[] candidates = {"android.app.Application", "android.content.Context"};
        for (String name : candidates) {
            try {
                Class<?> c = Class.forName(name, true, loader);
                try {
                    java.lang.reflect.Field f = c.getField("instance");
                    Object v = f.get(null);
                    if (v != null) return v;
                } catch (Throwable ignore) { /* 没有 instance 字段就走构造 */ }
                try {
                    return c.getDeclaredConstructor().newInstance();
                } catch (Throwable t2) {
                    // `#891` 静默吞掉会让「静态初始化炸了」这类故障变成 NoClassDefFound 猜谜
                    if (System.getenv("SPIDER_DEBUG") != null) t2.printStackTrace();
                }
            } catch (Throwable ignore) { /* 桩不存在就跳过 */ }
        }
        return null;
    }


    /**
     * `#891` 展开异常因果链。
     *
     * ExceptionInInitializerError / InvocationTargetException 的 toString() 不含根因：
     * 只回它的话，「蜘蛛静态初始化炸了」这类故障就变成猜谜（实测 AppDrama 就是这样定位的）。
     * 逐层展开 cause，最内层的类名 + 消息才是答案。
     */
    private static String exceptionChainOf(Throwable t) {
        StringBuilder sb = new StringBuilder(String.valueOf(t));
        Throwable seen = t;
        for (Throwable c = t.getCause(); c != null && c != seen; c = c.getCause()) {
            sb.append(" <- caused by ").append(c);
            seen = c;
        }
        return sb.toString();
    }
    private static boolean globalInited;

    /* ------------------------------------------------------------------
     * `#941` RemoteWexConfig 有界预热
     *
     * guard spider 的 <clinit>/init 只调 `merge.b0.f.q()` 读全局配置，没人调 `h()`
     * 就不会去拉远程 api.txt/item.txt ⇒ 18 站报「远程配置未初始化」或拼出 `/list...`
     * 相对 URL。这里在进程启动/首用时于后台拉一次，并：
     *  - 单飞（warmState 状态机）+ 线程内不重入；
     *  - 请求最多等 warmWaitMs（默认 8s），失败/超时不阻塞后续调用；
     *  - 结果（含失败原因）按 jar 缓存到 warmCacheFile，供跨进程复用与明确降级提示。
     * ------------------------------------------------------------------ */
    private static volatile boolean warmClassChecked;
    private static volatile boolean warmSupported;
    /** 0=未开始 1=进行中 2=成功 3=失败 */
    private static volatile int warmState;
    private static volatile String warmError = "";
    private static volatile long warmStartAt;
    private static volatile long warmFailUntil;
    private static volatile long warmWaitMs = 8_000L;
    private static volatile String warmCacheFile = "";
    private static final Object WARM_LOCK = new Object();
    private static final long WARM_FAIL_TTL_MS = 60_000L;

    /** guard 类是否存在（只会加载、不初始化，非 guard jar 直接跳过预热） */
    private static boolean warmClassPresent() {
        if (warmClassChecked) return warmSupported;
        synchronized (WARM_LOCK) {
            if (warmClassChecked) return warmSupported;
            try {
                Class<?> f = Class.forName("com.github.catvod.spider.merge.b0.f", false, loader);
                // 同名类不一定同版本（普通影视仓 jar 里也有 merge.b0.f）：必须确认有 h()/k()
                f.getMethod("h");
                f.getMethod("k");
                warmSupported = true;
            } catch (Throwable ignore) {
                // 没有 guard 的 RemoteWexConfig 就跳过预热，不能把普通源的合法空结果误判成「未配置」
                warmSupported = false;
            }
            warmClassChecked = true;
        }
        return warmSupported;
    }

    /** 启动/首用时触发一次；失败后 60s 内不重复打远程 */
    private static void maybeStartWarm() {
        if (!warmClassPresent()) return;
        if (warmState == 1 || warmState == 2) return;
        synchronized (WARM_LOCK) {
            if (warmState == 1 || warmState == 2) return;
            if (warmState == 3 && System.currentTimeMillis() < warmFailUntil) return;
            warmState = 1;
            warmStartAt = System.currentTimeMillis();
            Thread t = new Thread(new Runnable() {
                @Override public void run() { doWarm(); }
            }, "remote-wex-warm");
            t.setDaemon(true);
            t.start();
        }
    }

    /** 请求侧等待：总预算从预热开始计时（不是每个请求各等一遍） */
    private static void waitForWarm() {
        if (!warmSupported) return;
        maybeStartWarm();
        if (warmState != 1) return;
        long deadline = warmStartAt + warmWaitMs;
        synchronized (WARM_LOCK) {
            while (warmState == 1) {
                long left = deadline - System.currentTimeMillis();
                if (left <= 0) break;
                try {
                    WARM_LOCK.wait(Math.min(left, 100L));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }
    }

    /** 预热失败或等待超时：后续空结果/未初始化错误要降级成明确提示 */
    private static boolean warmUnavailable() {
        if (!warmSupported) return false;
        if (warmState == 3) return true;
        return warmState == 1 && System.currentTimeMillis() - warmStartAt > warmWaitMs;
    }

    private static boolean looksLikeRemoteConfigMissing(String msg) {
        if (msg == null) return false;
        return msg.contains("远程配置未初始化")
                || msg.contains("远程配置初始化")
                || msg.contains("请重启应用")
                || (msg.contains("Expected URL scheme") && msg.contains("no scheme"));
    }

    private static String remoteConfigHint() {
        String e = warmError;
        if (e == null || e.trim().isEmpty()) e = warmState == 1 ? "预热超时" : "未知错误";
        e = e.replace('\n', ' ').replace('\r', ' ');
        if (e.length() > 160) e = e.substring(0, 160);
        return "该站未配置：远程配置预热失败（" + e + "）；请稍后重试或换源";
    }

    private static void doWarm() {
        String err = "";
        String api = "";
        boolean ok = false;
        try {
            Class<?> f = Class.forName("com.github.catvod.spider.merge.b0.f", true, loader);
            f.getMethod("h").invoke(null);
            Object inst = f.getField("y").get(null);
            if (inst == null) {
                Object z = f.getField("z").get(null);
                err = z == null ? "远程配置为空" : String.valueOf(z);
            } else if (!((Boolean) f.getMethod("k").invoke(inst))) {
                err = "远程配置核心字段不完整";
            } else {
                ok = true;
                try {
                    Object a = f.getField("a").get(inst);
                    api = a == null ? "" : String.valueOf(a);
                } catch (Throwable ignore) { /* 字段名变化不影响预热结论 */ }
            }
        } catch (Throwable t) {
            Throwable c = (t instanceof InvocationTargetException && t.getCause() != null) ? t.getCause() : t;
            err = exceptionChainOf(c);
        }
        synchronized (WARM_LOCK) {
            if (ok) {
                warmState = 2;
                warmError = "";
                warmFailUntil = 0;
            } else {
                warmState = 3;
                warmError = err == null ? "" : err;
                warmFailUntil = System.currentTimeMillis() + WARM_FAIL_TTL_MS;
            }
            WARM_LOCK.notifyAll();
        }
        writeWarmCache(ok, api, err);
    }

    /** 读取上一进程的失败结果：新鲜失败不阻塞请求，直接给明确提示 */
    private static void loadWarmCache() {
        if (warmCacheFile == null || warmCacheFile.isEmpty()) return;
        try {
            File f = new File(warmCacheFile);
            if (!f.isFile()) return;
            java.util.Properties p = new java.util.Properties();
            FileInputStream in = new FileInputStream(f);
            try { p.load(in); } finally { in.close(); }
            long at = Long.parseLong(p.getProperty("at", "0"));
            if ("0".equals(p.getProperty("ok", "")) && at > 0 && System.currentTimeMillis() - at < WARM_FAIL_TTL_MS) {
                warmState = 3;
                warmError = p.getProperty("error", "");
                warmFailUntil = at + WARM_FAIL_TTL_MS;
            }
        } catch (Throwable ignore) { /* 缓存坏了就当没有 */ }
    }

    private static void writeWarmCache(boolean ok, String api, String error) {
        if (warmCacheFile == null || warmCacheFile.isEmpty()) return;
        try {
            File f = new File(warmCacheFile);
            File dir = f.getParentFile();
            if (dir != null && !dir.exists()) dir.mkdirs();
            java.util.Properties p = new java.util.Properties();
            p.setProperty("ok", ok ? "1" : "0");
            p.setProperty("at", String.valueOf(System.currentTimeMillis()));
            p.setProperty("api", api == null ? "" : api);
            p.setProperty("error", error == null ? "" : error.replace('\n', ' ').replace('\r', ' '));
            FileOutputStream out = new FileOutputStream(f);
            try { p.store(out, "RemoteWexConfig warm result (per jar)"); } finally { out.close(); }
        } catch (Throwable ignore) { /* 缓存失败不影响预热结果 */ }
    }

    /**
     * 上游 TVBox 在 App 启动时调 `com.github.catvod.spider.Init.init(context)`，
     * 之后各 spider 通过 `Init.context()` 取全局 Context。
     * 我们只调实例的 `init()` 是不够的 —— 实测 AliShare 就死在 `Init.context()` 为 null。
     */
    private static void initGlobal() {
        if (globalInited) return;
        globalInited = true;
        /**
         * ★ 注册 BouncyCastle（**排在末位**：默认算法仍走 SunJCE，只有它不认识的
         * 变换名才落到 BC）。实测瓜子 `Cipher.getInstance("RSA/None/PKCS1Padding")`
         * 直接抛「Cannot find any provider supporting RSA/None/PKCS1Padding」——
         * 这个变换是 Android 自带 BC 的专有写法，标准 JDK 没有 ⇒ token 初始化失败
         * ⇒ home 有分类、categoryContent 全空。
         */
        try {
            Class<?> bc = Class.forName("org.bouncycastle.jce.provider.BouncyCastleProvider", true, loader);
            java.security.Security.addProvider((java.security.Provider) bc.getDeclaredConstructor().newInstance());
        } catch (Throwable ignore) {
            // 没带 BC 就继续（其它源不依赖它）
            if (System.getenv("SPIDER_DEBUG") != null) System.err.println("[spider-bc] 未注册 BouncyCastle：" + ignore);
        }
        Object ctx = makeContext();
        // `#941` 脱壳 guard dex 的真实 spider 走 `InitOrigin.context()` 取全局 Context；
        // 它的 `init()` 会拉 ARM 的 libwex/GoProxy native，不能调，只把字段塞进去即可。
        initGuardOrigin(ctx);
        try {
            Class<?> init = Class.forName("com.github.catvod.spider.Init", true, loader);
            for (Method m : init.getMethods()) {
                if (!"init".equals(m.getName())) continue;
                Class<?>[] ps = m.getParameterTypes();
                if (ps.length == 1) { m.invoke(null, ctx); return; }
                if (ps.length == 2) { m.invoke(null, ctx, ""); return; }
            }
        } catch (Throwable ignore) {
            // 没有 Init 类或签名不同：不影响其它 spider
        }
        // 有些壳直接读 `Init.get().d`（Application 字段）而不是走 init 方法
        try {
            Class<?> init = Class.forName("com.github.catvod.spider.Init", true, loader);
            Object singleton = init.getMethod("get").invoke(null);
            java.lang.reflect.Field d = init.getField("d");
            if (singleton != null && d.get(singleton) == null) d.set(singleton, ctx);
        } catch (Throwable ignore) {
            // 字段名/签名不同就跳过
        }
    }

    /** `#941` InitOrigin 的 Context / filesDir 注入（不调 native init） */
    private static void initGuardOrigin(Object ctx) {
        if (ctx == null) return;
        try {
            Class<?> io = Class.forName("com.github.catvod.spider.InitOrigin", true, loader);
            Object singleton = io.getMethod("get").invoke(null);
            java.lang.reflect.Field c = io.getField("c");
            if (c.get(singleton) == null) c.set(singleton, ctx);
            try {
                Object files = ctx.getClass().getMethod("getFilesDir").invoke(ctx);
                java.lang.reflect.Field f = io.getField("f");
                if (files instanceof File && f.get(null) == null) f.set(null, ((File) files).getPath());
            } catch (Throwable ignore) { /* 桩没有 getFilesDir 就跳过 */ }
        } catch (Throwable ignore) {
            // 普通 jar 没有 InitOrigin
        }
        // `#941` 避免 ProxyOrigin 首次 getUrl 时扫描 8964..9999 全部端口
        try {
            Class<?> po = Class.forName("com.github.catvod.spider.ProxyOrigin", true, loader);
            java.lang.reflect.Field b = po.getField("b");
            if (b.getInt(null) == 0) b.setInt(null, 9978);
        } catch (Throwable ignore) { /* 没有 ProxyOrigin 就跳过 */ }
    }

    /** 尽力 init：spider 可能不重写 init，也可能签名不同；失败不影响后续调用 */
    private static void initIfPossible(Class<?> c, Object inst, String extend) {
        Object ctx = makeContext();
        for (Method im : c.getMethods()) {
            if (!"init".equals(im.getName())) continue;
            Class<?>[] ps = im.getParameterTypes();
            try {
                if (System.getenv("SPIDER_DEBUG") != null) {
                    // 诊断 ext 是否原样到达：csp_Bili 的 init 失败只报 gson NPE，看不到 key 名
                    System.err.println("[spider-init] try init/" + ps.length + " extend="
                            + (extend == null ? "null" : ("len=" + extend.length()
                            + " head=" + extend.substring(0, Math.min(120, extend.length())))));
                }
                if (ps.length == 1) { im.invoke(inst, ctx); return; }
                if (ps.length == 2) { im.invoke(inst, ctx, extend); return; }
            } catch (Throwable t3) {
                // `#893a` init 抛错时继续尝试其它重载；但 SPIDER_DEBUG 下必须打印——
                // 实测 csp_Bili 的 init 抛异常被这里吞掉后 this.a 永远为 null，
                // 表现是「无分类无内容」且日志一片干净，极难定位。
                // ★ 光打因果链不够：`NoClassDefFoundError: android/graphics/Bitmap`
                //   这种只能看到「缺哪个类」，看不到「谁在要它」——必须打完整栈
                //   （抛出点的帧就是缺桩的调用方），否则补桩只能靠猜。
                if (System.getenv("SPIDER_DEBUG") != null) {
                    System.err.println("[spider-init] " + exceptionChainOf(t3));
                    Throwable root = (t3 instanceof InvocationTargetException && t3.getCause() != null)
                            ? t3.getCause() : t3;
                    root.printStackTrace();
                }
            }
        }
    }

    /** 按方法名 + 实参兼容找第一个可调用的 public 方法 */
    private static Method findMethod(Class<?> c, String name, Object[] argv) throws NoSuchMethodException {
        for (Method m : c.getMethods()) {
            if (!m.getName().equals(name)) continue;
            Class<?>[] ps = m.getParameterTypes();
            if (ps.length != argv.length) continue;
            boolean ok = true;
            for (int i = 0; i < ps.length; i++) {
                Class<?> p = ps[i];
                Object v = argv[i];
                if (p == String.class && (v == null || v instanceof String)) continue;
                if ((p == boolean.class || p == Boolean.class) && v instanceof Boolean) continue;
                if ((p == int.class || p == Integer.class) && v instanceof Double) continue;
                if (!p.isInstance(v)) { ok = false; break; }
            }
            if (ok) return m;
        }
        throw new NoSuchMethodException(name);
    }

    /**
     * `#941` TVBox 本地代理约定：`proxy(Map)` 返回
     * `Object[]{int status, String mime, InputStream body[, Map headers]}`。
     * 判定只认这个形状（status 是数字 + body 是流），避免误伤普通 Object[] 返回。
     */
    private static boolean isProxyResult(Object[] a) {
        return a.length >= 3 && a[0] instanceof Number && a[2] instanceof InputStream;
    }

    /** 把代理返回值序列化成 `{status,mime,headers,body(base64)}` 字符串（外层仍是协议 data 字段） */
    private static String proxyEnvelope(Object[] a) throws IOException {
        int status = ((Number) a[0]).intValue();
        String mime = a[1] == null ? "application/octet-stream" : String.valueOf(a[1]);
        byte[] body = readAll((InputStream) a[2]);
        StringBuilder sb = new StringBuilder();
        sb.append("{\"status\":").append(status)
                .append(",\"mime\":").append(Json.quote(mime))
                .append(",\"body\":").append(Json.quote(Base64.getEncoder().encodeToString(body)));
        if (a.length > 3 && a[3] instanceof Map) {
            sb.append(",\"headers\":{");
            boolean first = true;
            for (Object e0 : ((Map<?, ?>) a[3]).entrySet()) {
                Map.Entry<?, ?> e = (Map.Entry<?, ?>) e0;
                if (e.getKey() == null || e.getValue() == null) continue;
                if (!first) sb.append(',');
                first = false;
                sb.append(Json.quote(String.valueOf(e.getKey()))).append(':')
                        .append(Json.quote(String.valueOf(e.getValue())));
            }
            sb.append('}');
        }
        return sb.append('}').toString();
    }

    /** 8KB 缓冲读完；代理响应可能很大，超过 64MB 直接报错而不是悄悄截断 */
    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        long total = 0;
        try {
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                total += n;
                if (total > 64L * 1024 * 1024) throw new IOException("proxy 响应超过 64MB");
            }
        } finally {
            try { in.close(); } catch (Throwable ignore) { }
        }
        return out.toByteArray();
    }

    private static String str(Object o) { return o == null ? "" : String.valueOf(o); }

    /** 只支持本协议会用到的 JSON 子集；解析失败抛异常由外层包成 ok=false 信封 */
    static final class Json {
        private final String s;
        private int i;
        private Json(String s) { this.s = s; }

        static Map<String, Object> parseObject(String text) {
            Json p = new Json(text);
            p.ws();
            Object v = p.value();
            if (!(v instanceof Map)) throw new IllegalArgumentException("请求不是 JSON 对象");
            @SuppressWarnings("unchecked")
            Map<String, Object> m = (Map<String, Object>) v;
            return m;
        }

        static String quote(String v) {
            StringBuilder b = new StringBuilder("\"");
            for (int k = 0; k < v.length(); k++) {
                char c = v.charAt(k);
                if (c == '"') b.append("\\\"");
                else if (c == '\\') b.append("\\\\");
                else if (c == '\n') b.append("\\n");
                else if (c == '\r') b.append("\\r");
                else if (c == '\t') b.append("\\t");
                else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                else b.append(c);
            }
            return b.append('"').toString();
        }

        private void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
        private char peek() { if (i >= s.length()) throw new IllegalArgumentException("JSON 意外结束"); return s.charAt(i); }

        private Object value() {
            ws();
            char c = peek();
            if (c == '{') return object();
            if (c == '[') return array();
            if (c == '"') return string();
            if (c == 't') { expect("true"); return Boolean.TRUE; }
            if (c == 'f') { expect("false"); return Boolean.FALSE; }
            if (c == 'n') { expect("null"); return null; }
            return number();
        }

        private void expect(String word) {
            if (!s.startsWith(word, i)) throw new IllegalArgumentException("非法 JSON 字面量");
            i += word.length();
        }

        private Map<String, Object> object() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            i++; // {
            ws();
            while (i < s.length() && peek() != '}') {
                ws();
                String k = string();
                ws();
                if (peek() != ':') throw new IllegalArgumentException("缺少 :");
                i++;
                m.put(k, value());
                ws();
                if (i < s.length() && peek() == ',') i++;
            }
            if (i < s.length()) i++; // }
            return m;
        }

        private List<Object> array() {
            List<Object> a = new ArrayList<Object>();
            i++; // [
            ws();
            while (i < s.length() && peek() != ']') {
                a.add(value());
                ws();
                if (i < s.length() && peek() == ',') i++;
            }
            if (i < s.length()) i++; // ]
            return a;
        }

        private String string() {
            if (peek() != '"') throw new IllegalArgumentException("期望字符串");
            i++;
            StringBuilder b = new StringBuilder();
            while (i < s.length()) {
                char c = s.charAt(i++);
                if (c == '"') return b.toString();
                if (c != '\\') { b.append(c); continue; }
                if (i >= s.length()) break;
                char e = s.charAt(i++);
                if (e == 'u' && i + 4 <= s.length()) {
                    b.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
                    i += 4;
                } else {
                    b.append(e == 'n' ? '\n' : e == 'r' ? '\r' : e == 't' ? '\t' : e);
                }
            }
            throw new IllegalArgumentException("字符串未闭合");
        }

        private Double number() {
            int start = i;
            while (i < s.length() && (Character.isDigit(s.charAt(i)) || s.charAt(i) == '-'
                    || s.charAt(i) == '.' || s.charAt(i) == 'e' || s.charAt(i) == 'E')) i++;
            if (start == i) throw new IllegalArgumentException("非法数字");
            return Double.valueOf(s.substring(start, i));
        }
    }
}
