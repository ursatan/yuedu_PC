package android.text.method;

import android.text.Spannable;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.widget.TextView;

/** `#941` ArrowKeyMovementMethod 桩。 */
public class ArrowKeyMovementMethod implements MovementMethod {
    private static final ArrowKeyMovementMethod INSTANCE = new ArrowKeyMovementMethod();

    public static MovementMethod getInstance() { return INSTANCE; }

    public void initialize(TextView widget, Spannable text) {}

    public boolean onKeyDown(TextView widget, Spannable text, int keyCode, KeyEvent event) { return false; }

    public boolean onTouchEvent(TextView widget, Spannable text, MotionEvent event) { return false; }
}
