package android.os;

/** `#902` SystemClock 桩：spider 用它做超时/耗时统计。 */
public final class SystemClock {
    private SystemClock() {}

    public static long uptimeMillis() { return System.nanoTime() / 1_000_000L; }

    public static long elapsedRealtime() { return System.nanoTime() / 1_000_000L; }

    public static long currentThreadTimeMillis() { return System.nanoTime() / 1_000_000L; }

    /** 真实实现会阻塞线程；这里**真睡**，否则「等 200ms 再试」的循环会变成忙等。 */
    public static void sleep(long ms) {
        try {
            Thread.sleep(Math.max(0, ms));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
