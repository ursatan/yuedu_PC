package android.graphics;

/** `#941` Path 桩。 */
public class Path {
    public Path() {}

    public void moveTo(float x, float y) {}

    public void lineTo(float x, float y) {}

    public void quadTo(float x1, float y1, float x2, float y2) {}

    public void cubicTo(float x1, float y1, float x2, float y2, float x3, float y3) {}

    public void close() {}

    public void reset() {}

    public void addRoundRect(RectF rect, float rx, float ry, Direction dir) {}

    public enum Direction { CW, CCW }
}
