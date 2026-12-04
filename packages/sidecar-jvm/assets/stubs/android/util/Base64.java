package android.util;

/**
 * `#891` **Base64 桩**（对齐 Android `android.util.Base64` 的常用面）。
 *
 * ## 为什么必须有
 * 不少 TVBox jar 的**字符串解混淆函数**（如 `com.github.catvod.utils.Str.d`）第一步就是
 * `Base64.decode(s, 11)`（NO_WRAP|NO_PADDING|URL_SAFE）。没有这个桩时，解混淆函数内部
 * catch 掉 NCDFE 返回**空串**，调用方拿空串去 `Charset.forName("")` /
 * `Pattern.compile("")` ⇒ 症状是「静态初始化炸了 / ClassNotFound」，完全看不出真因。
 * （实测：`AppDrama.<clinit>` → `Charset.forName("")` 就是这么来的。）
 *
 * ## flags 语义（Android 官方）
 * | flag | 值 | 含义 |
 * |---|---|---|
 * | DEFAULT | 0 | 标准 base64，带换行（76 字符） |
 * | NO_PADDING | 1 | 去掉末尾 `=` |
 * | NO_WRAP | 2 | 不换行 |
 * | CRLF | 4 | 换行用 \r\n |
 * | URL_SAFE | 8 | 用 `-_` 代替 `+/` |
 * | NO_CLOSE | 16 | 编码不加尾随 `==`（对 decode 无影响） |
 */
public final class Base64 {
    public static final int DEFAULT = 0;
    public static final int NO_PADDING = 1;
    public static final int NO_WRAP = 2;
    public static final int CRLF = 4;
    public static final int URL_SAFE = 8;
    public static final int NO_CLOSE = 16;

    private Base64() {}

    /** Android 语义的 decode：忽略空白；URL_SAFE 时先换回标准字母表；补齐 padding */
    public static byte[] decode(String str, int flags) {
        if (str == null) throw new IllegalArgumentException("null");
        String s = str.replaceAll("\\s+", "");
        if ((flags & URL_SAFE) != 0) s = s.replace('-', '+').replace('_', '/');
        int pad = s.length() % 4;
        if (pad == 1) {
            // Android 对非法长度抛 IllegalArgumentException（与标准一致）
            throw new IllegalArgumentException("bad base-64");
        }
        if (pad != 0) s = s + "====".substring(pad);
        try {
            return java.util.Base64.getDecoder().decode(s);
        } catch (IllegalArgumentException e) {
            // 与 Android 一致：decode 失败抛 IllegalArgumentException
            throw new IllegalArgumentException("bad base-64", e);
        }
    }

    public static byte[] decode(byte[] input, int flags) {
        return decode(new String(input, java.nio.charset.StandardCharsets.ISO_8859_1), flags);
    }

    public static byte[] decode(byte[] input, int offset, int len, int flags) {
        byte[] slice = new byte[len];
        System.arraycopy(input, offset, slice, 0, len);
        return decode(new String(slice, java.nio.charset.StandardCharsets.ISO_8859_1), flags);
    }

    /** Android 语义的 encode：按 flags 决定 URL 安全 / padding / 换行 */
    public static byte[] encode(byte[] input, int flags) {
        return encode(input, 0, input == null ? 0 : input.length, flags);
    }

    public static byte[] encode(byte[] input, int offset, int len, int flags) {
        if (input == null) throw new IllegalArgumentException("null");
        String out;
        if ((flags & URL_SAFE) != 0) {
            out = java.util.Base64.getUrlEncoder().encodeToString(slice(input, offset, len));
        } else {
            out = java.util.Base64.getEncoder().encodeToString(slice(input, offset, len));
        }
        if ((flags & NO_PADDING) != 0 || (flags & NO_CLOSE) != 0) {
            out = out.replace("=", "");
        }
        if ((flags & (NO_WRAP)) == 0) {
            // DEFAULT 档按 76 字符换行（Android 行为）；测试/解混淆几乎都用 NO_WRAP，这里兜个底
            StringBuilder sb = new StringBuilder(out.length() + out.length() / 38 + 4);
            for (int i = 0; i < out.length(); i += 76) {
                if (i > 0) sb.append((flags & CRLF) != 0 ? "\r\n" : "\n");
                sb.append(out, i, Math.min(out.length(), i + 76));
            }
            out = sb.toString();
        }
        return out.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
    }

    public static String encodeToString(byte[] input, int flags) {
        return new String(encode(input, flags), java.nio.charset.StandardCharsets.US_ASCII);
    }

    public static String encodeToString(byte[] input, int offset, int len, int flags) {
        return new String(encode(input, offset, len, flags), java.nio.charset.StandardCharsets.US_ASCII);
    }

    private static byte[] slice(byte[] input, int offset, int len) {
        if (offset == 0 && len == input.length) return input;
        byte[] out = new byte[len];
        System.arraycopy(input, offset, out, 0, len);
        return out;
    }
}
