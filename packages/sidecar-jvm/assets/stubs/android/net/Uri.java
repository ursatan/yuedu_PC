package android.net;

/** `#893a` Uri 桩：parse/取值按字符串语义。 */
public class Uri {
    private final String s;
    private Uri(String s) { this.s = s; }
    public static Uri parse(String s) { return new Uri(s); }
    public String getPath() { return s == null ? "" : s.replaceFirst("^[a-z]+://[^/]*", ""); }
    public String getQueryParameter(String k) { return null; }
    public String toString() { return s; }
}
