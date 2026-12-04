package android.os;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * `#891` S3c 链接桩：主线程消息队列（简化为后台调度线程）。
 *
 * `#941` **延迟任务不能再同步执行**：guard 的进度看门狗
 * （`com.github.catvod.spider.merge.f.b`，case 2）会 `postDelayed(this, 45000)`；
 * 桩忽略 delay 直接 run ⇒ run 里又 postDelayed(this) ⇒ 立刻无限递归
 * `StackOverflowError`，把 `RemoteWexConfig.p()` 从中间打断，远程配置永远建不起来。
 *
 * 现在按 Android 语义：
 *  - `post`（无延迟）仍同步执行，保持既有 spider 的初始化时序；
 *  - `postDelayed` 延迟 > 0 时投递到**单线程 daemon 调度器**，不在调用栈上递归；
 *  - `removeCallbacks` 取消对应延迟任务。
 */
public class Handler {
    private static final ScheduledExecutorService SCHEDULER =
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "android-handler");
                t.setDaemon(true);
                return t;
            });
    private final ConcurrentHashMap<Runnable, ScheduledFuture<?>> delayed =
            new ConcurrentHashMap<Runnable, ScheduledFuture<?>>();

    public Handler() {}
    public Handler(Looper looper) {}

    public boolean post(Runnable r) {
        if (r != null) r.run();
        return true;
    }

    public boolean postDelayed(Runnable r, long delay) {
        if (r == null) return true;
        if (delay <= 0) {
            r.run();
            return true;
        }
        final Runnable task = r;
        ScheduledFuture<?> f = SCHEDULER.schedule(() -> {
            delayed.remove(task);
            try {
                task.run();
            } catch (Throwable ignore) {
                // 与 Android 一致：未捕获异常不应拖垮调度线程
            }
        }, delay, TimeUnit.MILLISECONDS);
        delayed.put(task, f);
        return true;
    }

    public void removeCallbacks(Runnable r) {
        if (r == null) return;
        ScheduledFuture<?> f = delayed.remove(r);
        if (f != null) f.cancel(false);
    }

    public void removeCallbacksAndMessages(Object token) {}

    public Message obtainMessage() { return new Message(); }
    public Message obtainMessage(int what) { Message m = new Message(); m.what = what; return m; }
    public boolean sendEmptyMessage(int what) { return true; }
    public boolean sendMessage(Message m) { return true; }
    public void handleMessage(Message m) {}
}
