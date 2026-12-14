package android.text;

/** `#941` Layout 桩：TextView.getLayout() 返回类型。 */
public abstract class Layout {
    public int getLineCount() { return 0; }

    public int getHeight() { return 0; }
}
