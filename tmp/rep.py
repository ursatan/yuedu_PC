import io, sys
def rep(path, pairs):
    s = io.open(path, encoding="utf-8", newline="").read()
    crlf = s.count("\r\n"); nl = "\r\n" if crlf and crlf == s.count("\n") else "\n"
    for old, new in pairs:
        o = old.replace("\n", nl); n = new.replace("\n", nl)
        assert o in s, path + " :: " + old[:70]
        s = s.replace(o, n, 1)
    io.open(path, "w", encoding="utf-8", newline="").write(s)
    crlf2 = s.count("\r\n"); lf2 = s.count("\n") - crlf2
    assert not (crlf2 and lf2), path + " 行尾被污染"
    print("ok", path.split("/")[-1], "nl=" + repr(nl))
