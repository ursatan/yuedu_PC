package android.view;

/**
 * `#902` View 桩（扩展版）：sidecar 无 UI，所有布局/绘制方法空实现。
 *
 * 加这些成员不是为了「能画出界面」，而是为了让 **jar 的字节码校验通过**：
 * spider 里大量工具类/对话框的方法签名带 View 与监听器接口，缺一个就是
 * `NoClassDefFoundError`（实测虎斑播百度盘时炸在 LinearLayout 上，链条完全一样）。
 *
 * ⚠️ 监听器必须是 **interface**（真实 Android 就是接口）：写成 class 会
 * `IncompatibleClassChangeError: Found class, but interface was expected`。
 */
public class View {
    public static final int VISIBLE = 0;
    public static final int INVISIBLE = 4;
    public static final int GONE = 8;

    public interface OnClickListener {
        void onClick(View v);
    }

    public interface OnLongClickListener {
        boolean onLongClick(View v);
    }

    public interface OnKeyListener {
        boolean onKey(View v, int keyCode, KeyEvent event);
    }

    public void setVisibility(int v) {}
    public int getVisibility() { return VISIBLE; }
    public void post(Runnable r) { if (r != null) r.run(); }
    public void postDelayed(Runnable r, long d) { if (r != null) r.run(); }
    public void invalidate() {}
    public void requestLayout() {}
    public void setOnClickListener(OnClickListener l) {}
    public void setOnLongClickListener(OnLongClickListener l) {}
    public void setOnKeyListener(OnKeyListener l) {}
    public void setTag(Object o) {}
    public Object getTag() { return null; }
    public void setBackgroundColor(int color) {}
    public void setBackground(android.graphics.drawable.Drawable d) {}
    public void setPadding(int l, int t, int r, int b) {}
    public void setAlpha(float a) {}
    public void setEnabled(boolean e) {}
    public boolean isEnabled() { return true; }
    public void setFocusable(boolean f) {}
    public void setFocusableInTouchMode(boolean f) {}
    public boolean requestFocus() { return true; }
    public void setLayoutParams(ViewGroup.LayoutParams p) {}
    public ViewGroup.LayoutParams getLayoutParams() { return new ViewGroup.LayoutParams(0, 0); }
    public int getWidth() { return 0; }
    public int getHeight() { return 0; }
    public int getMeasuredWidth() { return 0; }
    public int getMeasuredHeight() { return 0; }
    public void measure(int w, int h) {}
    public void layout(int l, int t, int r, int b) {}
    public View findViewById(int id) { return null; }
    public void setMinimumWidth(int w) {}
    public void setMinimumHeight(int h) {}
    public void clearAnimation() {}
    public android.content.Context getContext() { return new android.content.Context(); }
    public ViewTreeObserver getViewTreeObserver() { return new ViewTreeObserver(); }

    // `#941` PanConfig/UI 内部类会调到这些成员
    public int getId() { return 0; }
    public android.content.res.Resources getResources() { return new android.content.res.Resources(); }
    public View getRootView() { return this; }
    public int getScrollY() { return 0; }
    public boolean isClickable() { return true; }
    public boolean isFocused() { return false; }
    public boolean isSelected() { return false; }
    public boolean isShown() { return false; }
    public View findViewWithTag(Object tag) { return null; }
    public void setBackgroundTintList(android.content.res.ColorStateList tint) {}
    public void setActivated(boolean activated) {}
    public void setClickable(boolean clickable) {}
    public void setScaleX(float scaleX) {}
    public void setScaleY(float scaleY) {}
    public void setSelected(boolean selected) {}
    public void setMeasuredDimension(int measuredWidth, int measuredHeight) {}
    public android.graphics.drawable.Drawable getBackground() { return null; }
    public android.os.IBinder getWindowToken() { return null; }
    public boolean performClick() { return true; }
    public void setContentDescription(CharSequence d) {}
}
