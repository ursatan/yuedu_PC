package android.graphics;

import java.io.InputStream;

/**
 * `#894` Movie 桩（GIF 解码器）。
 *
 * 真实 Android 用它把 GIF 解成可绘制帧；sidecar 不画图，所以
 * `decodeStream` 一律返回 null —— 调用方本来就在 `if (movie != null)` 里分支，
 * 拿到 null 只是「没有动图」，不会破坏数据解析。
 *
 * 实测来源：豆瓣系 init 自检报 `NoClassDefFoundError: android/graphics/Movie`
 * （名字里带「扫描转换器」，属于登录/扫码支线，被 catch 吞掉）。
 */
public class Movie {

    private Movie() {}

    public static Movie decodeStream(InputStream is) { return null; }

    public static Movie decodeByteArray(byte[] data, int offset, int length) { return null; }

    public static Movie decodeFile(String pathName) { return null; }

    public int width() { return 0; }

    public int height() { return 0; }

    public int duration() { return 0; }

    public boolean isOpaque() { return false; }

    public int getDuration() { return 0; }

    public void setTime(int relativeMilliseconds) { /* 无帧可跳 */ }
}
