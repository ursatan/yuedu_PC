package android.widget;

import android.content.Context;
import android.graphics.Canvas;
import android.text.Editable;
import android.util.AttributeSet;

/** `#941` EditText 桩：PanConfig 等站有内部类继承 EditText。 */
public class EditText extends TextView {
    public EditText() {}

    public EditText(Context c) { super(c); }

    public EditText(Context c, AttributeSet a) { super(c, a); }

    public void onAttachedToWindow() {}

    public void onDetachedFromWindow() {}

    public void onDraw(Canvas c) {}

    public void onSelectionChanged(int selStart, int selEnd) {}

    public void onScrollChanged(int l, int t, int oldl, int oldt) {}

    public void setCursorVisible(boolean visible) {}

    public Editable getText() { return null; }

    public void setSelection(int index) {}

    public void setSelection(int start, int stop) {}
}
