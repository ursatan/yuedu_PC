package android.database;

/** `#941` Cursor 桩：FakeAi115Share 等站用 provider 查询本地分享库。 */
public interface Cursor {
    int getCount();

    int getColumnIndex(String columnName);

    String getString(int columnIndex);

    int getInt(int columnIndex);

    long getLong(int columnIndex);

    boolean isNull(int columnIndex);

    boolean moveToFirst();

    boolean moveToNext();

    void close();
}
