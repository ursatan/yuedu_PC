package android.view;

/** `#893a` View 桩：sidecar 无 UI，布局方法空实现。 */
public class View {
    public void setVisibility(int v) {}
    public void post(Runnable r) { if (r != null) r.run(); }
    public void postDelayed(Runnable r, long d) { if (r != null) r.run(); }
    public void invalidate() {}
    public void requestLayout() {}
}
