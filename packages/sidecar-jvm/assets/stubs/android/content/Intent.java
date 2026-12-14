package android.content;

/**
 * `#893a` Intent 桩：spider 用它描述「跳浏览器登录 / 回调」。
 * sidecar 无 UI —— 携带的 URI/action 仅存取，不派发。
 */
public class Intent {
    private String action;
    private android.net.Uri data;
    public Intent() {}
    public Intent(String action) { this.action = action; }
    public Intent(String action, android.net.Uri uri) { this.action = action; this.data = uri; }
    public Intent(Context pkg, Class<?> cls) {}
    public String getAction() { return action; }
    public android.net.Uri getData() { return data; }
    public Intent setData(android.net.Uri u) { this.data = u; return this; }
    public Intent putExtra(String k, String v) { return this; }
    public Intent putExtra(String k, boolean v) { return this; }
    public String getStringExtra(String k) { return null; }
    public boolean getBooleanExtra(String k, boolean d) { return d; }
    public String[] getStringArrayExtra(String k) { return null; }
    public void setFlags(int f) {}
    public int getFlags() { return 0; }
}
