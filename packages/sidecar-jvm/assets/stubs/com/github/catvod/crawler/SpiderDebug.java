package com.github.catvod.crawler;

/**
 * spider 的静态调试桩。
 *
 * 默认**吞掉**日志（否则一次列表请求能刷几百行），但 `SPIDER_DEBUG=1` 时打到 stderr ——
 * spider 把内部失败（HTTP 超时、解析异常）写成日志而不是抛异常的情况很常见，
 * 不把日志放出来就只能看到「返回空」，无法定位。
 */
public final class SpiderDebug {
    private static final boolean ON = System.getenv("SPIDER_DEBUG") != null;

    public static void log(String s) { if (ON) System.err.println("[spider] " + s); }
    public static void log(Object o) { if (ON) System.err.println("[spider] " + o); }
    public static void log(Throwable t) { if (ON) t.printStackTrace(); }
    public static void d(String s) { log(s); }
    public static void e(String s) { log(s); }
}
