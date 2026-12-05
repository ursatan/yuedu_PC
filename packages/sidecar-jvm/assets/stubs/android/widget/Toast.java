package android.widget;
import android.content.Context;
/**
 * `#892` Toast 桩：spider 报错/成功提示都走它。sidecar 无 UI ⇒ 只留日志。
 */
public class Toast {
    public static final int LENGTH_SHORT = 0;
    public static final int LENGTH_LONG = 1;
    private Toast(android.content.Context c) {}
    public static Toast makeText(Context c, CharSequence msg, int dur) {
        if (msg != null && msg.length() > 0) System.out.println("[toast] " + msg);
        return new Toast(c);
    }
    public static Toast makeText(Context c, int resId, int dur) { return new Toast(c); }
    public void show() {}
    public void setText(CharSequence m) {}
    public void setDuration(int d) {}
    public void cancel() {}
}
