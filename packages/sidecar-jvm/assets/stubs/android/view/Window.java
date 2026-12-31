package android.view;

/** `#893a` Window 桩：sidecar 无 UI。 */
public class Window {
    public void addFlags(int flags) {}
    public void clearFlags(int flags) {}
    public void setSoftInputMode(int mode) {}
    public View getDecorView() { return null; }
}
