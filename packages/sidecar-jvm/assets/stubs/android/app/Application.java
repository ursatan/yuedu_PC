package android.app;
/** `#891` D-S2 最小 Application 桩（继承 Context 桩） */
public class Application extends android.content.Context {
    public static Application instance = new Application();
}
