package com.github.catvod.crawler;
/** drpy/jar spider 常用的静态调试桩：吞掉日志，不影响返回。 */
public final class SpiderDebug {
    public static void log(String s) {}
    public static void log(Object o) {}
    public static void log(Throwable t) {}
    public static void d(String s) {}
    public static void e(String s) {}
}
