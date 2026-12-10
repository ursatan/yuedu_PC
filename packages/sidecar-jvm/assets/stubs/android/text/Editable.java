package android.text;

/**
 * `#941` Editable 桩（真实 Android：Editable extends Spannable extends CharSequence）。
 * 必须是 interface：spider 用 invoke-interface 调用。
 */
public interface Editable extends CharSequence {
    Editable delete(int start, int end);

    Editable insert(int where, CharSequence text);

    Editable replace(int st, int en, CharSequence text);
}
