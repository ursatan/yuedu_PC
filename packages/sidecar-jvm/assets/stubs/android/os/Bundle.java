package android.os;
import java.util.HashMap;
public class Bundle {
    private final HashMap<String,Object> m = new HashMap<String,Object>();
    public void putString(String k, String v) { m.put(k, v); }
    public String getString(String k) { Object v = m.get(k); return v instanceof String ? (String) v : null; }
}
