package android.content.pm;

/** `#941` ApplicationInfo 桩：只补 spider 会读的字段。 */
public class ApplicationInfo {
    public String packageName = "com.example.tvbox";
    public String sourceDir = "";
    public String dataDir = "";
    public String nativeLibraryDir = "";
    public int uid = 10000;
    public int targetSdkVersion = 33;
    public boolean debuggable = false;
}
