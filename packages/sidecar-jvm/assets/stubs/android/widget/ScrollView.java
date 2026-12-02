package android.widget;

import android.content.Context;
import android.view.ViewGroup;

/**
 * `#902` ScrollView 桩（真实 Android：extends FrameLayout）。
 * 这里直接继承 ViewGroup —— 只为让 jar 里的类型解析通过，不做滚动。
 */
public class ScrollView extends ViewGroup {
    public ScrollView() {}

    public ScrollView(Context c) {}

    public void setFillViewport(boolean b) {}

    public void scrollTo(int x, int y) {}

    public void smoothScrollTo(int x, int y) {}
}
