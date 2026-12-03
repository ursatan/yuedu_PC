package android.webkit;
/** `#891` 评估用最小桩：只为类链接，不渲染页面（是否真实现待评估）。 */
public class WebViewClient {
    public boolean shouldOverrideUrlLoading(Object view, String url) { return false; }
}
