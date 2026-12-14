package android.animation;

import android.view.animation.Interpolator;

/** `#893a` ValueAnimator 桩：sidecar 无 UI，动画方法全部空实现。 */
public class ValueAnimator {
    public static ValueAnimator ofFloat(float... values) { return new ValueAnimator(); }
    public void setDuration(long d) {}
    public void setInterpolator(Interpolator i) {}
    public void setRepeatCount(int c) {}
    public void setRepeatMode(int m) {}
    public void addUpdateListener(Object l) {}
    public void start() {}
    public void cancel() {}
}
