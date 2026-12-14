package android.app;

import android.content.Context;
import android.content.DialogInterface;
import android.view.View;

/** `#902` Dialog 桩：show/dismiss 只切状态，不建任何窗口。 */
public class Dialog implements DialogInterface {
    private boolean showing;
    private OnDismissListener dismissListener;

    public Dialog(Context c) {}

    public Dialog(Context c, int theme) {}

    public void show() { showing = true; }

    public void dismiss() {
        showing = false;
        if (dismissListener != null) dismissListener.onDismiss(this);
    }

    public void cancel() { dismiss(); }

    public boolean isShowing() { return showing; }

    public void setOnDismissListener(OnDismissListener l) { dismissListener = l; }

    public void setCancelable(boolean b) {}

    public void setCanceledOnTouchOutside(boolean b) {}

    public View findViewById(int id) { return null; }

    public Context getContext() { return new Context(); }
}
