package android.os;
public class Message {
    public int what;
    public int arg1;
    public int arg2;
    public Object obj;
    public void setData(android.os.Bundle b) {}
    public android.os.Bundle getData() { return new android.os.Bundle(); }
}
