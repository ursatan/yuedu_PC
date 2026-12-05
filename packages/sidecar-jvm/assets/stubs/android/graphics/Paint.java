package android.graphics;

/** `#902` Paint 桩：绘制参数只存不用（sidecar 没有画布）。 */
public class Paint {
    public enum Style { FILL, STROKE, FILL_AND_STROKE }

    public enum Align { LEFT, CENTER, RIGHT }

    public enum Cap { BUTT, ROUND, SQUARE }

    public enum Join { MITER, ROUND, BEVEL }

    public static class FontMetrics {
        public float ascent;
        public float descent;
        public float top;
        public float bottom;
        public float leading;
    }

    private int color = Color.BLACK;
    private float textSize = 12f;
    private boolean antiAlias;
    private Style style = Style.FILL;

    public Paint() {}

    public Paint(int flags) {}

    public void setColor(int c) { color = c; }
    public int getColor() { return color; }
    public void setAlpha(int a) {}
    public void setTextSize(float s) { textSize = s; }
    public float getTextSize() { return textSize; }
    public void setAntiAlias(boolean b) { antiAlias = b; }
    public boolean isAntiAlias() { return antiAlias; }
    public void setStyle(Style s) { style = s; }
    public Style getStyle() { return style; }
    public void setStrokeWidth(float w) {}
    public void setStrokeCap(Cap c) {}
    public void setStrokeJoin(Join j) {}
    public void setStrokeMiter(float m) {}
    public void setShadowLayer(float radius, float dx, float dy, int color) {}
    public void setPathEffect(Object effect) {}
    public void getFontMetrics(FontMetrics metrics) { if (metrics != null) { metrics.ascent = -textSize; metrics.descent = 2f; metrics.top = -textSize; metrics.bottom = 2f; } }
    public FontMetrics getFontMetrics() { FontMetrics m = new FontMetrics(); getFontMetrics(m); return m; }
    public void setShader(Object shader) {}
    public void setTypeface(Typeface tf) {}
    public void setFakeBoldText(boolean b) {}
    public void setDither(boolean b) {}
    public void setFilterBitmap(boolean b) {}
    public void setSubpixelText(boolean b) {}
    public void setLinearText(boolean b) {}
    public void setTextAlign(Align a) {}
    public float measureText(String text) { return text == null ? 0f : text.length() * textSize * 0.6f; }
    public float measureText(CharSequence text, int start, int end) { return (end - start) * textSize * 0.6f; }
    public void setARGB(int a, int r, int g, int b) {}
    public void reset() {}
}
