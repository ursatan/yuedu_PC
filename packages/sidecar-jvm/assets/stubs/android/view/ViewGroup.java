package android.view;

import java.util.ArrayList;
import java.util.List;

/**
 * `#902` ViewGroup 桩：只做「子 View 记账」，不做任何布局计算。
 *
 * 真实 Android：`ViewGroup.LayoutParams` / `MarginLayoutParams` 是**静态嵌套类**，
 * 通过 `addView(child, new LinearLayout.LayoutParams(...))` 使用 ——
 * 嵌套类的二进制名是 `ViewGroup$LayoutParams`，必须原样提供。
 */
public class ViewGroup extends View {

    public static class LayoutParams {
        public static final int MATCH_PARENT = -1;
        public static final int WRAP_CONTENT = -2;
        public static final int FILL_PARENT = -1;
        public int width;
        public int height;
        public LayoutParams(int w, int h) { this.width = w; this.height = h; }
    }

    public static class MarginLayoutParams extends LayoutParams {
        public int leftMargin;
        public int topMargin;
        public int rightMargin;
        public int bottomMargin;
        public MarginLayoutParams(int w, int h) { super(w, h); }
        public void setMargins(int l, int t, int r, int b) {
            leftMargin = l; topMargin = t; rightMargin = r; bottomMargin = b;
        }
    }

    private final List<View> children = new ArrayList<View>();

    public void addView(View child) { if (child != null) children.add(child); }
    public void addView(View child, int index) { if (child != null) children.add(child); }
    public void addView(View child, LayoutParams p) { if (child != null) children.add(child); }
    public void addView(View child, int w, int h) { if (child != null) children.add(child); }
    public void addView(View child, int index, LayoutParams p) { if (child != null) children.add(child); }
    public void removeView(View child) { children.remove(child); }
    public void removeViewAt(int i) { if (i >= 0 && i < children.size()) children.remove(i); }
    public void removeAllViews() { children.clear(); }
    public int getChildCount() { return children.size(); }
    public View getChildAt(int i) { return i >= 0 && i < children.size() ? children.get(i) : null; }
    public void setClipChildren(boolean b) {}
}
