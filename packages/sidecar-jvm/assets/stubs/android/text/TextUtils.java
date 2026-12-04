package android.text;

/**
 * `#893a` TextUtils 桩：大量 spider 在 init/home 里用它判空。
 * 缺它 ⇒ init 阶段 NoSuchMethodError（被 spider 内部 catch 吞掉）⇒
 * 配置字段永远为空，表现为「无分类无内容」而日志一片干净。
 */
public final class TextUtils {
    private TextUtils() {}

    public static boolean isEmpty(CharSequence s) { return s == null || s.length() == 0; }
    public static boolean isEmpty(String s) { return s == null || s.length() == 0; }
    public static int getTrimmedLength(CharSequence s) { return s == null ? 0 : s.toString().trim().length(); }
    public static boolean isDigitsOnly(CharSequence s) {
        if (s == null || s.length() == 0) return false;
        for (int i = 0; i < s.length(); i += 1) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }
    /** 真实签名是 Iterable（spider 用它拼剧集/线路，缺它 ⇒ detail 直接 NoSuchMethodError） */
    public static String join(CharSequence delimiter, Iterable<?> tokens) {
        StringBuilder sb = new StringBuilder();
        boolean first = true;
        if (tokens != null) {
            for (Object t : tokens) {
                if (!first) sb.append(delimiter);
                sb.append(t);
                first = false;
            }
        }
        return sb.toString();
    }

    public static String join(CharSequence delimiter, Object[] tokens) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < tokens.length; i += 1) {
            if (i > 0) sb.append(delimiter);
            sb.append(tokens[i]);
        }
        return sb.toString();
    }
    /** `#902` TextView.setEllipsize 的参数类型（真实 Android 是 TextUtils 里的枚举） */
    public enum TruncateAt { START, MIDDLE, END, MARQUEE }
}
