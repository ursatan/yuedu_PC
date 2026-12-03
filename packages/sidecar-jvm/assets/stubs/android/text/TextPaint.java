package android.text;

import android.graphics.Paint;

/**
 * `#902` TextPaint 桩 —— 注意包名是 **android.text**（不是 graphics）。
 * 真实 Android：`android.text.TextPaint extends android.graphics.Paint`，
 * 放错包名的后果是 NoClassDefFoundError: android/text/TextPaint（实测撞过）。
 */
public class TextPaint extends Paint {
    public int bgColor;
    public int baselineShift;
    public float density = 2f;
    public int linkColor;

    public TextPaint() {}

    public TextPaint(int flags) {}

    public TextPaint(Paint p) {}
}
