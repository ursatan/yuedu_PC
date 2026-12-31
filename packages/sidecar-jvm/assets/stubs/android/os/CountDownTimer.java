package android.os;

/**
 * `#894` CountDownTimer 桩：spider 用它做「验证码倒计时 / 任务超时」。
 * sidecar 里没有真实延时需求（一次调用最多 20s，且倒计时不影响返回数据），
 * 所以 **只保证类可加载、方法可调**，`start()` 不真起线程。
 *
 * 实测来源：豆瓣系（`csp_Douban`）init 自检报
 * `NoClassDefFoundError: android/os/CountDownTimer`（被 catch 吞掉，但会让
 * 「验证码登录」整条支线不可用）。
 */
public abstract class CountDownTimer {
    private final long millisInFuture;
    private final long countDownInterval;

    public CountDownTimer(long millisInFuture, long countDownInterval) {
        this.millisInFuture = millisInFuture;
        this.countDownInterval = countDownInterval;
    }

    public final long getMillisInFuture() { return millisInFuture; }

    public final long getCountDownInterval() { return countDownInterval; }

    /** 不真起线程：调用方只是「启动了倒计时」，不依赖 tick 也能继续 */
    public synchronized final CountDownTimer start() { return this; }

    public synchronized final void cancel() { /* 无计时器可停 */ }

    public abstract void onTick(long millisUntilFinished);

    public abstract void onFinish();
}
