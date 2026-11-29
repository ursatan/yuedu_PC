package android.os;
/** `#891` S3c 链接桩：主线程消息队列不做真实调度（sidecar 内无 UI 线程）。 */
public class Handler {
    public Handler() {}
    public Handler(Looper looper) {}
    public boolean post(Runnable r) { if (r != null) r.run(); return true; }
    public boolean postDelayed(Runnable r, long delay) { if (r != null) r.run(); return true; }
    public void removeCallbacks(Runnable r) {}
    public void removeCallbacksAndMessages(Object token) {}
    public Message obtainMessage() { return new Message(); }
    public Message obtainMessage(int what) { Message m = new Message(); m.what = what; return m; }
    public boolean sendEmptyMessage(int what) { return true; }
    public boolean sendMessage(Message m) { return true; }
    public void handleMessage(Message m) {}
}
