package android.view;

/**
 * `#902` ViewTreeObserver 桩：spider 常用来「等布局完成再算尺寸」，
 * sidecar 没有布局 ⇒ 回调永不触发（空实现即可，绝不能让类缺失）。
 */
public class ViewTreeObserver {
    public interface OnGlobalLayoutListener {
        void onGlobalLayout();
    }

    public void addOnGlobalLayoutListener(OnGlobalLayoutListener l) {}

    public void removeOnGlobalLayoutListener(OnGlobalLayoutListener l) {}

    public boolean isAlive() { return true; }
}
