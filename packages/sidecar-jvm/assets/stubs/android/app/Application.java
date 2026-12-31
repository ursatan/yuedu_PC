package android.app;

/** `#891` D-S2 最小 Application 桩（继承 Context 桩）。 */
public class Application extends android.content.Context {
    public static Application instance = new Application();

    /** `#893a` 生命周期回调桩（spider 注册监听用，sidecar 无生命周期不派发）。 */
    public interface ActivityLifecycleCallbacks {
        void onActivityCreated(android.app.Activity activity, android.os.Bundle savedInstanceState);
        void onActivityStarted(android.app.Activity activity);
        void onActivityResumed(android.app.Activity activity);
        void onActivityPaused(android.app.Activity activity);
        void onActivityStopped(android.app.Activity activity);
        void onActivitySaveInstanceState(android.app.Activity activity, android.os.Bundle outState);
        void onActivityDestroyed(android.app.Activity activity);
    }

    public void registerActivityLifecycleCallbacks(ActivityLifecycleCallbacks cb) {}
    public void unregisterActivityLifecycleCallbacks(ActivityLifecycleCallbacks cb) {}
}
