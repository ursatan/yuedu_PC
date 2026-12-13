package android.content;
/** `#891` D-S2 最小 Android 桩：只为链接，不模拟真实行为。 */
public class Context {
    public android.content.Context getApplicationContext() { return this; }
    public android.content.Context getBaseContext() { return this; }
    public String getPackageName() { return "com.example.tvbox"; }
    public Object getSystemService(String name) { return null; }
    public android.content.SharedPreferences getSharedPreferences(String name, int mode) {
        /**
         * `#895` **按文件名复用同一份**（对齐 Android 的按名缓存）。
         * 上一版每次 new 一个空 map ⇒ 写 cookie 的地方与读 cookie 的地方不是同一个对象，
         * 表现为网盘源「未找到相关Cookie」，用户以为 cookie 没配。
         */
        if (System.getenv("SPIDER_DEBUG") != null) System.err.println("[prefs] getSharedPreferences(" + name + ")");
        return android.content.SharedPreferencesImpl.of(name);
    }
    // `#893a` 真实签名返回 java.io.File——返回 String 的桩一被调用就是 NoSuchMethodError
    //（被 spider 内部 catch 吞掉 ⇒ 配置缓存永远失败，表现为「无分类无内容」）。
    public java.io.File getCacheDir() { return new java.io.File(System.getProperty("java.io.tmpdir"), "tvbox-cache"); }
    public java.io.File getFilesDir() { return new java.io.File(System.getProperty("java.io.tmpdir"), "tvbox-files"); }
    public java.io.File getExternalFilesDir(String type) {
        return new java.io.File(System.getProperty("java.io.tmpdir"), "tvbox-ext");
    }
    public android.content.res.Resources getResources() { return new android.content.res.Resources(); }
    public android.content.pm.ApplicationInfo getApplicationInfo() { return new android.content.pm.ApplicationInfo(); }
    public String getPackageResourcePath() { return ""; }
    public String getPackageCodePath() { return ""; }
}
