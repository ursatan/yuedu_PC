package android.content;

import java.util.Set;

/**
 * `#893s` SharedPreferences 桩 —— **必须是 interface**（真实 Android 是接口）。
 *
 * 实测（苹果/橘子/大鹅三站 init 全挂）：
 * `IncompatibleClassChangeError: Found class android.content.SharedPreferences,
 * but interface was expected` —— spider 按接口调用（invokeinterface），
 * 桩写成 class 就类型不匹配，init 直接炸并被吞 ⇒「无分类无内容」。
 * 实现见 `SharedPreferencesImpl`（内存版，不做落盘）。
 */
public interface SharedPreferences {
    String getString(String key, String defValue);

    int getInt(String key, int defValue);

    long getLong(String key, long defValue);

    float getFloat(String key, float defValue);

    boolean getBoolean(String key, boolean defValue);

    Set<String> getStringSet(String key, Set<String> defValues);

    boolean contains(String key);

    java.util.Map<String, ?> getAll();

    Editor edit();

    interface Editor {
        Editor putString(String key, String value);

        Editor putInt(String key, int value);

        Editor putLong(String key, long value);

        Editor putFloat(String key, float value);

        Editor putBoolean(String key, boolean value);

        Editor putStringSet(String key, Set<String> values);

        Editor remove(String key);

        Editor clear();

        void apply();

        boolean commit();
    }
}
