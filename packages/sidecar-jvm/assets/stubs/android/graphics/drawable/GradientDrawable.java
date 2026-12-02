package android.graphics.drawable;

/**
 * `#902` GradientDrawable 桩：spider 用它画圆角背景/按钮。
 * `Orientation` 是嵌套枚举（二进制名 `GradientDrawable$Orientation`）。
 */
public class GradientDrawable extends Drawable {
    public enum Orientation { TOP_BOTTOM, TR_BL, RIGHT_LEFT, BR_TL, BOTTOM_TOP, BL_TR, LEFT_RIGHT, TL_BR }

    private int color;

    public GradientDrawable() {}

    public void setColor(int argb) { color = argb; }

    public void setColor(int argb, int i) { color = argb; }

    public int getColor() { return color; }

    public void setCornerRadius(float radius) {}

    public void setCornerRadii(float[] radii) {}

    public void setStroke(int width, int color) {}

    public void setOrientation(Orientation o) {}

    public void setGradientType(int type) {}

    public void setShape(int shape) {}
}
