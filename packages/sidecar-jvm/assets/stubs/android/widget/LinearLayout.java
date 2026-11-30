package android.widget;

import android.content.Context;
import android.view.ViewGroup;

/**
 * `#902` LinearLayout 桩。
 *
 * 实测来源：虎斑（`csp_PanCms`）播百度盘时
 * `NoClassDefFoundError: android/widget/LinearLayout` ——
 * 播放链路里某工具类的**方法签名**带它（弹「正在转存」的进度条对话框），
 * JVM 校验该类时就要解析，缺类直接把整条播放打挂（跟 Bitmap 那次一模一样）。
 *
 * 真实 Android：`LinearLayout.LayoutParams` 是嵌套类（`LinearLayout$LayoutParams`），
 * 且 `setOrientation(VERTICAL)` 的常量长在 LinearLayout 上。
 */
public class LinearLayout extends ViewGroup {
    public static final int HORIZONTAL = 0;
    public static final int VERTICAL = 1;

    public static class LayoutParams extends ViewGroup.MarginLayoutParams {
        public static final int MATCH_PARENT = -1;
        public static final int WRAP_CONTENT = -2;
        public float weight;
        public int gravity;
        public LayoutParams(int w, int h) { super(w, h); }
        public LayoutParams(int w, int h, float weight) { super(w, h); this.weight = weight; }
    }

    private int orientation = VERTICAL;

    public LinearLayout() {}

    public LinearLayout(Context c) {}

    public void setOrientation(int o) { orientation = o; }
    public int getOrientation() { return orientation; }
    public void setGravity(int g) {}
    public void setWeightSum(float w) {}
    public void setBaselineAligned(boolean b) {}
}
