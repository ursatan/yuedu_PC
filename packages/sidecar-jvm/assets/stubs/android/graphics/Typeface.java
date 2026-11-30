package android.graphics;

/**
 * `#902` Typeface 桩：字体在这里没有意义，只保留常量与工厂方法。
 * （spider 会 `Typeface.DEFAULT_BOLD` / `create(String,int)` 来设标题样式。）
 */
public class Typeface {
    public static final int NORMAL = 0;
    public static final int BOLD = 1;
    public static final int ITALIC = 2;
    public static final int BOLD_ITALIC = 3;
    public static final Typeface DEFAULT = new Typeface();
    public static final Typeface DEFAULT_BOLD = new Typeface();
    public static final Typeface SANS_SERIF = new Typeface();
    public static final Typeface MONOSPACE = new Typeface();

    public static Typeface create(String family, int style) { return new Typeface(); }

    public static Typeface create(Typeface base, int style) { return new Typeface(); }

    public int getStyle() { return NORMAL; }
}
