package android.widget;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.drawable.Drawable;
import android.view.View;

/**
 * `#902` ImageView 桩：spider 用它显示二维码/封面。
 * `ScaleType` 是嵌套枚举（二进制名 `ImageView$ScaleType`），必须照原样给。
 */
public class ImageView extends View {
    public enum ScaleType { MATRIX, FIT_XY, FIT_START, FIT_CENTER, FIT_END, CENTER, CENTER_CROP, CENTER_INSIDE }

    private Bitmap bitmap;

    public ImageView() {}

    public ImageView(Context c) {}

    public void setImageBitmap(Bitmap b) { bitmap = b; }
    public void setImageDrawable(Drawable d) {}
    public void setImageResource(int resId) {}
    public void setScaleType(ScaleType t) {}
    public void setAdjustViewBounds(boolean b) {}
    public Drawable getDrawable() { return null; }
    public Bitmap getBitmap() { return bitmap; }
}
