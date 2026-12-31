package android.view;

/** `#902` KeyEvent 桩：只用来匹配方法签名 + 读键码。 */
public class KeyEvent {
    public static final int ACTION_DOWN = 0;
    public static final int ACTION_UP = 1;
    public static final int KEYCODE_BACK = 4;
    public static final int KEYCODE_ENTER = 66;
    public static final int KEYCODE_DPAD_CENTER = 23;
    public static final int KEYCODE_ESCAPE = 111;

    private final int action;
    private final int keyCode;

    public KeyEvent(int action, int keyCode) {
        this.action = action;
        this.keyCode = keyCode;
    }

    public int getAction() { return action; }
    public int getKeyCode() { return keyCode; }
}
