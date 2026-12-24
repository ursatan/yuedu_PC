package android.text.method;

import android.text.Spannable;
import android.view.KeyEvent;
import android.view.MotionEvent;

/** `#941` MovementMethod 桩（真实 Android 为接口）。 */
public interface MovementMethod {
    void initialize(android.widget.TextView widget, Spannable text);

    boolean onKeyDown(android.widget.TextView widget, Spannable text, int keyCode, KeyEvent event);

    boolean onTouchEvent(android.widget.TextView widget, Spannable text, MotionEvent event);
}
