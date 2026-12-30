package android.graphics;

import java.io.InputStream;

/** `#902` BitmapFactory 桩：sidecar 不解码图片，返回 null（调用方都有 null 分支）。 */
public class BitmapFactory {

    public static class Options {
        public boolean inJustDecodeBounds;
        public int inSampleSize = 1;
        public int outWidth;
        public int outHeight;
        public String outMimeType;
    }

    public static Bitmap decodeByteArray(byte[] data, int offset, int length) { return null; }

    public static Bitmap decodeByteArray(byte[] data, int offset, int length, Options opts) { return null; }

    public static Bitmap decodeStream(InputStream is) { return null; }

    public static Bitmap decodeStream(InputStream is, android.graphics.Rect outPadding, Options opts) { return null; }

    public static Bitmap decodeFile(String pathName) { return null; }

    public static Bitmap decodeFile(String pathName, Options opts) { return null; }

    public static Bitmap decodeResource(Object res, int id) { return null; }
}
