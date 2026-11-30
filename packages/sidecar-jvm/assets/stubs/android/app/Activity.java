package android.app;

import android.content.Context;
import android.view.WindowManager;
import android.view.Window;

/**
 * `#893a` Activity 桩（真实签名对齐上游 ABI）。
 *
 * spider 用它取 token / 启动浏览器回调（如夸克、B 站的登录态流程）。
 * sidecar 无 UI：getWindowManager/getWindow 返回桩，其余空实现。
 */
public class Activity extends Context {
    public Application getApplication() { return null; }
    public android.content.ComponentName getComponentName() { return new android.content.ComponentName("com.example.tvbox", "StubActivity"); }
    public WindowManager getWindowManager() { return new WindowManager(); }
    public Window getWindow() { return new Window(); }
    public void finish() {}
    public boolean isFinishing() { return true; }
    public boolean isDestroyed() { return true; }
    public int checkSelfPermission(String perm) { return 0; /* PERMISSION_GRANTED */ }
    public <T extends android.view.View> T findViewById(int id) { return null; }
    public void runOnUiThread(Runnable r) { if (r != null) r.run(); }
    public void startActivityForResult(android.content.Intent i, int code) {}
}
