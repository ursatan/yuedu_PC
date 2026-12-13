package android.content;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/**
 * `#895` SharedPreferences 的内存实现（**按文件名共享一份**）。
 *
 * ## 为什么必须按 name 复用
 * 上一版每次 `getSharedPreferences()` 都 `new` 一个空 map ⇒
 * 「写进去的 cookie」和「读出来的 cookie」是**两个不同的对象**，永远读不到。
 * 真实 Android 是按文件名缓存单例的（`ContextImpl` 里一个 sSharedPrefsCache），
 * 这个差异直接决定了**网盘 cookie 能不能被 spider 看到**。
 *
 * ## `seed()` 是给侧车的注入口
 * PC 端没有 Android 登录对话框，cookie 来自「浏览器扫码登录」或用户粘贴。
 * 侧车启动后把 cookie 按 `prefs 文件名 + key` 播种进来，spider 读到的就与
 * App 端扫码后完全一致 —— 这才是「PC 等效实现」的关键一环。
 */
public class SharedPreferencesImpl implements SharedPreferences {

    /** 文件名 → 唯一实例（对齐 Android 的按名缓存语义） */
    private static final Map<String, SharedPreferencesImpl> REGISTRY = new HashMap<String, SharedPreferencesImpl>();

    private final String name;
    private final Map<String, Object> data = new HashMap<String, Object>();

    private SharedPreferencesImpl(String name) { this.name = name; }

    /** 取（或创建）某个文件名对应的实例 */
    public static synchronized SharedPreferencesImpl of(String name) {
        String key = name == null ? "default" : name;
        SharedPreferencesImpl sp = REGISTRY.get(key);
        if (sp == null) {
            sp = new SharedPreferencesImpl(key);
            REGISTRY.put(key, sp);
        }
        return sp;
    }

    /**
     * 从外部播种一个键值（侧车注入网盘 cookie / 站点配置用）。
     * 返回 true 表示这个键之前不存在。
     */
    public static synchronized boolean seed(String prefsName, String key, String value) {
        return seedValue(prefsName, key, value);
    }

    /**
     * `#941` 带类型的播种：`ext.prefs` 里的 number/boolean 要按 getInt/getLong/getBoolean
     * 的语义存，否则 Emby 的 `Wex_Emby_Choose`（int）永远读默认值。
     * 侧车 JSON 解析器把数字统一解析成 Double，这里按「整数且在 int 范围」收敛成 Integer。
     */
    public static synchronized boolean seedValue(String prefsName, String key, Object value) {
        SharedPreferencesImpl sp = of(prefsName);
        Object v = value;
        if (v instanceof Double) {
            double d = (Double) v;
            if (d == Math.rint(d) && !Double.isInfinite(d)) {
                if (d >= Integer.MIN_VALUE && d <= Integer.MAX_VALUE) v = (int) d;
                else v = (long) d;
            }
        }
        boolean fresh = !sp.data.containsKey(key);
        sp.data.put(key, v);
        return fresh;
    }

    /**
     * `#941` 撤销上一请求播种的键：侧车是长生命周期 JVM，不能把 A 站的
     * `Wex_Alist_url`/`Wex_quark_cookie` 泄漏给没配置的 B 站。
     */
    public static synchronized void remove(String prefsName, String key) {
        of(prefsName).data.remove(key);
    }

    /** 诊断：当前所有 prefs 文件与键名 —— `SPIDER_DEBUG` 下打日志用 */
    public static synchronized String dumpNames() {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, SharedPreferencesImpl> e : REGISTRY.entrySet()) {
            sb.append(e.getKey()).append("=").append(e.getValue().data.keySet()).append("; ");
        }
        return sb.toString();
    }

    public String name() { return name; }

    private static boolean debug() { return System.getenv("SPIDER_DEBUG") != null; }

    public String getString(String k, String def) {
        Object v = data.get(k);
        if (debug()) System.err.println("[prefs] " + name + ".getString(" + k + ") => " + (v instanceof String ? "命中" : "未命中"));
        return v instanceof String ? (String) v : def;
    }

    public int getInt(String k, int def) {
        Object v = data.get(k);
        if (debug()) System.err.println("[prefs] " + name + ".getInt(" + k + ") => " + (v instanceof Integer ? "命中" : "未命中"));
        return v instanceof Integer ? (Integer) v : def;
    }

    public boolean getBoolean(String k, boolean def) {
        Object v = data.get(k);
        return v instanceof Boolean ? (Boolean) v : def;
    }

    public long getLong(String k, long def) {
        Object v = data.get(k);
        return v instanceof Long ? (Long) v : def;
    }

    public float getFloat(String k, float def) {
        Object v = data.get(k);
        return v instanceof Float ? (Float) v : def;
    }

    @SuppressWarnings("unchecked")
    public Set<String> getStringSet(String k, Set<String> def) {
        Object v = data.get(k);
        return v instanceof Set ? (Set<String>) v : def;
    }

    public boolean contains(String k) {
        boolean has = data.containsKey(k);
        if (debug()) System.err.println("[prefs] " + name + ".contains(" + k + ") => " + has);
        return has;
    }

    public Map<String, ?> getAll() { return new HashMap<String, Object>(data); }

    public Editor edit() {
        return new Editor() {
            public Editor putString(String k, String v) {
                data.put(k, v);
                if (debug()) System.err.println("[prefs] " + name + ".put(" + k + ") len=" + (v == null ? 0 : v.length()));
                return this;
            }
            public Editor putInt(String k, int v) { data.put(k, v); return this; }
            public Editor putLong(String k, long v) { data.put(k, v); return this; }
            public Editor putFloat(String k, float v) { data.put(k, v); return this; }
            public Editor putBoolean(String k, boolean v) { data.put(k, v); return this; }
            public Editor putStringSet(String k, Set<String> v) { data.put(k, v); return this; }
            public Editor remove(String k) { data.remove(k); return this; }
            public Editor clear() { data.clear(); return this; }
            public void apply() { }
            public boolean commit() { return true; }
        };
    }
}
