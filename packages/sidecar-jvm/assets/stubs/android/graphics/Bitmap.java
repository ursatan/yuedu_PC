package android.graphics;

import java.io.OutputStream;

/**
 * `#894` Bitmap 桩（sidecar 无图形栈，只保证**类能加载、方法能调**）
 *
 * ## 为什么必须有
 * 实测 苹果/橘子/大鹅（tan2.php 的 AppDrama/AppDramaV5/YunDuo）**init 直接炸在这里**：
 * ```
 * NoClassDefFoundError: android/graphics/Bitmap
 *   at com.github.catvod.spider.Danmu.check
 * ```
 * 根因不是「用了图片」，而是 `Danmu.check` 调用的工具类 `merge.H.a` 的**方法签名**里
 * 带 `Bitmap`（`e(BitMatrix)` / `j(int,int,String)` 生成二维码）—— JVM 在**校验**
 * 该类时就要解析 `Bitmap`，缺类 ⇒ 整个 `init` 中断 ⇒ home/category 全空。
 * 也就是说：**一个从没被调用的二维码方法，能让三条源整体不可用**。
 *
 * ## 语义
 * 只实现「有像素数组」的最小形态：宽高 + int[]。真正画图/编码是无意义的，
 * 但 spider 里 Bitmap 基本只出现在二维码/封面这两条 UI 支线，被调用也不影响数据解析。
 */
public class Bitmap {

    /** 颜色格式（仅作常量存在；`createBitmap` 不看它） */
    public enum Config { ALPHA_8, RGB_565, ARGB_4444, ARGB_8888 }

    /** 压缩格式（`compress` 不真编码，仅按 PNG 头写 1 字节占位） */
    public enum CompressFormat { JPEG, PNG, WEBP }

    private final int width;
    private final int height;
    private int[] pixels;
    private boolean recycled;

    private Bitmap(int w, int h) {
        this.width = Math.max(1, w);
        this.height = Math.max(1, h);
        this.pixels = new int[this.width * this.height];
    }

    public static Bitmap createBitmap(int w, int h, Config config) { return new Bitmap(w, h); }

    public static Bitmap createBitmap(int[] colors, int w, int h, Config config) {
        Bitmap b = new Bitmap(w, h);
        int n = Math.min(colors == null ? 0 : colors.length, b.pixels.length);
        for (int i = 0; i < n; i++) b.pixels[i] = colors[i];
        return b;
    }

    public static Bitmap createBitmap(Bitmap src) {
        if (src == null) return null;
        Bitmap b = new Bitmap(src.width, src.height);
        System.arraycopy(src.pixels, 0, b.pixels, 0, Math.min(src.pixels.length, b.pixels.length));
        return b;
    }

    public static Bitmap createScaledBitmap(Bitmap src, int w, int h, boolean filter) { return new Bitmap(w, h); }

    public int getWidth() { return width; }

    public int getHeight() { return height; }

    public int getByteCount() { return pixels.length * 4; }

    public int getRowBytes() { return width * 4; }

    public Config getConfig() { return Config.ARGB_8888; }

    public boolean isRecycled() { return recycled; }

    public void recycle() { recycled = true; }

    public void eraseColor(int color) { java.util.Arrays.fill(pixels, color); }

    public void setPixels(int[] px, int offset, int stride, int x, int y, int w, int h) {
        if (px == null) return;
        int i = 0;
        for (int row = 0; row < h; row++) {
            int src = offset + row * stride;
            int dst = (y + row) * width + x;
            for (int col = 0; col < w; col++) {
                if (dst + col < 0 || dst + col >= pixels.length) break;
                if (src + col >= px.length) break;
                pixels[dst + col] = px[src + col];
            }
            i += w;
        }
    }

    public void getPixels(int[] px, int offset, int stride, int x, int y, int w, int h) {
        if (px == null) return;
        for (int row = 0; row < h; row++) {
            int dst = offset + row * stride;
            int src = (y + row) * width + x;
            for (int col = 0; col < w; col++) {
                if (src + col < 0 || src + col >= pixels.length) break;
                if (dst + col >= px.length) break;
                px[dst + col] = pixels[src + col];
            }
        }
    }

    /**
     * 不真编码：只保证「不抛异常、返回 true、流里有一个字节」。
     * 调用方（二维码保存到相册之类）在 sidecar 里没有可观察的副作用。
     */
    public boolean compress(CompressFormat format, int quality, OutputStream out) {
        if (out == null) return false;
        try {
            out.write(0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
