package android.app;

import android.content.Context;
import android.content.DialogInterface;
import android.view.View;
import android.widget.Button;

/**
 * `#902` AlertDialog 桩（含 `AlertDialog.Builder`）。
 *
 * 为什么必须补：jar 里 `CookieLoginDialog` 的**静态初始化**就要解析这个类，
 * 缺了它整条网盘支线连「读取已有的 cookie」都做不到
 * （实测：`NoClassDefFoundError: android/graphics/Bitmap` 修好后紧接着是 LinearLayout，
 *  再往上就是 AlertDialog —— 一层层补就是为这个）。
 *
 * 语义：`Builder.create()` 只造对象、`show()` 什么都不做（sidecar 没有窗口）。
 */
public class AlertDialog extends Dialog implements DialogInterface {
    public static final int THEME_DEVICE_DEFAULT_DARK = 4;
    public static final int THEME_DEVICE_DEFAULT_LIGHT = 5;

    protected AlertDialog(Context c) { super(c); }

    public void setTitle(CharSequence t) {}

    public void setMessage(CharSequence m) {}

    public void setView(View v) {}

    public void setCancelable(boolean b) {}

    public Button getButton(int which) { return new Button(); }

    public static class Builder {
        private final Context context;
        private CharSequence title;
        private CharSequence message;
        private View view;
        private boolean cancelable = true;

        public Builder(Context c) { this.context = c; }

        public Builder setTitle(CharSequence t) { title = t; return this; }
        public Builder setTitle(int resId) { return this; }
        public Builder setMessage(CharSequence m) { message = m; return this; }
        public Builder setMessage(int resId) { return this; }
        public Builder setView(View v) { view = v; return this; }
        public Builder setView(View v, int l, int t, int r, int b) { view = v; return this; }
        public Builder setCancelable(boolean b) { cancelable = b; return this; }
        public Builder setPositiveButton(CharSequence text, OnClickListener l) { return this; }
        public Builder setPositiveButton(int resId, OnClickListener l) { return this; }
        public Builder setNegativeButton(CharSequence text, OnClickListener l) { return this; }
        public Builder setNegativeButton(int resId, OnClickListener l) { return this; }
        public Builder setNeutralButton(CharSequence text, OnClickListener l) { return this; }
        public Builder setOnDismissListener(OnDismissListener l) { return this; }
        public Builder setOnCancelListener(OnCancelListener l) { return this; }
        public Builder setOnKeyListener(OnKeyListener l) { return this; }
        public Builder setCustomTitle(View v) { return this; }
        public Builder setIcon(int resId) { return this; }

        public AlertDialog create() {
            AlertDialog d = new AlertDialog(context);
            d.setCancelable(cancelable);
            if (view != null) d.setView(view);
            return d;
        }

        public AlertDialog show() {
            AlertDialog d = create();
            d.show();
            return d;
        }
    }
}
