package android.os;

import java.io.File;

/**
 * `#893d` Environment 桩：spider 用它找外部存储目录（下载/缓存路径）。
 * sidecar 无 Android 存储 ⇒ 全部指向 JVM 临时目录。
 */
public final class Environment {
    private Environment() {}
    public static final String MEDIA_MOUNTED = "mounted";
    public static File getExternalStorageDirectory() { return new File(System.getProperty("java.io.tmpdir"), "tvbox-ext"); }
    public static File getDownloadCacheDirectory() { return new File(System.getProperty("java.io.tmpdir"), "tvbox-cache"); }
    public static File getExternalStoragePublicDirectory(String type) { return new File(System.getProperty("java.io.tmpdir"), "tvbox-pub"); }
    public static String getExternalStorageState() { return MEDIA_MOUNTED; }
    public static boolean isExternalStorageEmulated() { return true; }
}
