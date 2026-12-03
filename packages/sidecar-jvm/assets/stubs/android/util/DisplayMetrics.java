package android.util;

/** `#902` DisplayMetrics 桩：只保留密度字段（spider 用它把 dp 换算成 px）。 */
public class DisplayMetrics {
    public float density = 2f;
    public float scaledDensity = 2f;
    public int densityDpi = 320;
    public int widthPixels = 1080;
    public int heightPixels = 1920;
    public float xdpi = 320f;
    public float ydpi = 320f;
}
