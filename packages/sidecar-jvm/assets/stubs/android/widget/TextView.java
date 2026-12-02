package android.widget;

import android.content.Context;
import android.view.View;

/**
 * `#902` TextView 桩：只保留「设文本/颜色/字号/对齐」这些被 spider 调用的入口。
 * 真实 Android 里 TextView 直接继承 View（不是 ViewGroup）。
 */
public class TextView extends View {
    private CharSequence text = "";

    public TextView() {}

    public TextView(Context c) {}

    public TextView(Context c, android.util.AttributeSet a) {}

    public void setText(CharSequence t) { text = t == null ? "" : t; }
    public void setText(int resId) {}
    public CharSequence getText() { return text; }
    public void setTextColor(int color) {}
    public void setTextSize(float size) {}
    public void setTextSize(int unit, float size) {}
    public void setTextIsSelectable(boolean b) {}
    public void setGravity(int g) {}
    public void setTypeface(android.graphics.Typeface tf) {}
    public void setLineSpacing(float add, float mult) {}
    public void setMaxLines(int n) {}
    public void setEllipsize(android.text.TextUtils.TruncateAt at) {}
    public void setSingleLine(boolean b) {}
    public void append(CharSequence t) { text = String.valueOf(text) + t; }
    public void setTextAppearance(int resId) {}
}
