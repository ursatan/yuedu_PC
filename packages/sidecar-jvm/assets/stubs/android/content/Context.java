package android.content;
/** `#891` D-S2 最小 Android 桩：只为链接，不模拟真实行为。 */
public class Context {
    public android.content.Context getApplicationContext() { return this; }
    public android.content.Context getBaseContext() { return this; }
    public String getPackageName() { return "com.example.tvbox"; }
    public Object getSystemService(String name) { return null; }
    public android.content.SharedPreferences getSharedPreferences(String name, int mode) {
        return new android.content.SharedPreferences();
    }
    public String getExternalFilesDir(String type) { return System.getProperty("java.io.tmpdir"); }
    public String getFilesDir() { return System.getProperty("java.io.tmpdir"); }
    public android.content.res.Resources getResources() { return new android.content.res.Resources(); }
}
