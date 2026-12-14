package android.text;

/** `#941` TextWatcher 桩（真实 Android 为接口）。 */
public interface TextWatcher {
    void beforeTextChanged(CharSequence s, int start, int count, int after);

    void onTextChanged(CharSequence s, int start, int before, int count);

    void afterTextChanged(Editable s);
}
