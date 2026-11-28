package android.content;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
/** 内存版 SharedPreferences（不做落盘；S3 再接 KV 持久化）。 */
public class SharedPreferences {
    public interface Editor {
        Editor putString(String k, String v);
        Editor putInt(String k, int v);
        Editor putBoolean(String k, boolean v);
        Editor putStringSet(String k, Set<String> v);
        Editor remove(String k);
        Editor clear();
        void apply();
        boolean commit();
    }
    private final Map<String,Object> data = new HashMap<String,Object>();
    public String getString(String k, String def) { Object v=data.get(k); return v instanceof String?(String)v:def; }
    public int getInt(String k, int def) { Object v=data.get(k); return v instanceof Integer?(Integer)v:def; }
    public boolean getBoolean(String k, boolean def) { Object v=data.get(k); return v instanceof Boolean?(Boolean)v:def; }
    public Set<String> getStringSet(String k, Set<String> def) { Object v=data.get(k); return v instanceof Set?(Set<String>)v:def; }
    public boolean contains(String k) { return data.containsKey(k); }
    public Map<String,?> getAll() { return new HashMap<String,Object>(data); }
    public Editor edit() { return new Editor() {
        public Editor putString(String k,String v){data.put(k,v);return this;}
        public Editor putInt(String k,int v){data.put(k,v);return this;}
        public Editor putBoolean(String k,boolean v){data.put(k,v);return this;}
        public Editor putStringSet(String k,Set<String> v){data.put(k,v);return this;}
        public Editor remove(String k){data.remove(k);return this;}
        public Editor clear(){data.clear();return this;}
        public void apply(){}
        public boolean commit(){return true;}
    }; }
}
