package android.content;

/** `#893a` ComponentName 桩（Activity.getComponentName 返回值）。 */
public class ComponentName {
    private final String pkg;
    private final String cls;
    public ComponentName(String pkg, String cls) { this.pkg = pkg; this.cls = cls; }
    public String getPackageName() { return pkg; }
    public String getClassName() { return cls; }
    public String toString() { return "ComponentName{" + pkg + "/" + cls + "}"; }
}
