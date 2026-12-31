package android.graphics;

/** `#941` Canvas 桩：sidecar 无绘制。 */
public class Canvas {
    public Canvas() {}

    public Canvas(Bitmap bitmap) {}

    public void drawColor(int color) {}

    public void drawRect(float l, float t, float r, float b, Paint paint) {}

    public void drawRoundRect(RectF rect, float rx, float ry, Paint paint) {}

    public void drawRoundRect(float l, float t, float r, float b, float rx, float ry, Paint paint) {}

    public void drawCircle(float cx, float cy, float radius, Paint paint) {}

    public void drawLine(float startX, float startY, float stopX, float stopY, Paint paint) {}

    public void drawArc(RectF oval, float startAngle, float sweepAngle, boolean useCenter, Paint paint) {}

    public void drawPath(Path path, Paint paint) {}

    public void drawBitmap(Bitmap bitmap, float left, float top, Paint paint) {}

    public boolean clipRect(float l, float t, float r, float b) { return true; }

    public int saveLayer(RectF bounds, Paint paint, int saveFlags) { return 0; }

    public void restoreToCount(int saveCount) {}

    public int getWidth() { return 0; }

    public int getHeight() { return 0; }

    public void drawText(String text, float x, float y, Paint paint) {}

    public int save() { return 0; }

    public void restore() {}

    public void translate(float dx, float dy) {}

    public void scale(float sx, float sy) {}
}
