package android.webkit;

/**
 * `#1016` 回调桩：`CookieManager.removeAllCookies(cb)` / WebView 的 JS 求值都用它。
 *
 * 之前没有这个类型，jar 里凡是「implements android.webkit.ValueCallback」的类
 * （登录用的 WebView 助手）一加载就 `NoClassDefFoundError`。
 */
public interface ValueCallback<T> {
    void onReceiveValue(T value);
}
