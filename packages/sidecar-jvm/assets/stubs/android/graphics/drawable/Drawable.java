package android.graphics.drawable;

/** `#902` Drawable 桩：抽象类（真实 Android 是 abstract class），子类只需能加载。 */
public abstract class Drawable {
    public void setAlpha(int alpha) {}

    public void setBounds(int l, int t, int r, int b) {}

    public int getIntrinsicWidth() { return 0; }

    public int getIntrinsicHeight() { return 0; }

    public boolean isStateful() { return false; }
}
