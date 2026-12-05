package android.content.res;

/** `#941` ColorStateList 桩。 */
public class ColorStateList {
    private final int color;

    public ColorStateList(int color) { this.color = color; }

    public static ColorStateList valueOf(int color) { return new ColorStateList(color); }

    public int getDefaultColor() { return color; }
}
