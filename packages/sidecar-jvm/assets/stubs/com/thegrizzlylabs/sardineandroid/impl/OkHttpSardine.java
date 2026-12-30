/*
 * `#941` WebDAV 最小客户端：只用 JDK 11+ 的 `java.net.http.HttpClient`
 * （支持任意 HTTP 方法，不像 HttpURLConnection 会拒绝 PROPFIND）。
 *
 * 覆盖 Guard dex 实际用到的：
 *  - `list(url)`   → PROPFIND Depth:1，解析 207 Multi-Status → List<DavResource>（可变 ArrayList）
 *  - `get(url)`    → GET 取流
 *  - `exists` / `createDirectory` / `put` → 供其它 spider 的写路径使用
 *
 * ★ `list` 的首元素必须是「被请求的集合本身」：WebDAV spider 无条件 `remove(0)`。
 *   服务端通常会把集合自己放进 Depth:1 响应；个别不返回时这里补一条，避免误删第一个子项。
 */
package com.thegrizzlylabs.sardineandroid.impl;

import com.thegrizzlylabs.sardineandroid.DavResource;
import com.thegrizzlylabs.sardineandroid.Sardine;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Duration;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Date;
import java.util.List;

import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;

public class OkHttpSardine implements Sardine {
    private static final String DAV = "DAV:";
    private static final String PROPFIND_BODY = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            + "<d:propfind xmlns:d=\"DAV:\"><d:prop>"
            + "<d:displayname/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/>"
            + "</d:prop></d:propfind>";

    private final HttpClient client;
    private String username = "";
    private String password = "";

    public OkHttpSardine() {
        this.client = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .followRedirects(HttpClient.Redirect.NORMAL)
                .connectTimeout(Duration.ofSeconds(20))
                .build();
    }

    @Override
    public void setCredentials(String username, String password) {
        this.username = username == null ? "" : username;
        this.password = password == null ? "" : password;
    }

    @Override
    public List<DavResource> list(String url) {
        HttpResponse<String> resp = send("PROPFIND", url, PROPFIND_BODY, 1);
        int code = resp.statusCode();
        if (code != 207 && code != 200) {
            throw new IllegalStateException("WebDAV PROPFIND " + url + " -> HTTP " + code);
        }
        return parse(resp.body(), url);
    }

    @Override
    public boolean exists(String url) {
        try {
            int code = send("PROPFIND", url, null, 0).statusCode();
            return (code >= 200 && code < 300) || code == 207;
        } catch (RuntimeException e) {
            return false;
        }
    }

    @Override
    public void createDirectory(String url) {
        int code = send("MKCOL", url, null, -1).statusCode();
        if ((code >= 200 && code < 300) || code == 405) return; // 405 = 已存在
        throw new IllegalStateException("WebDAV MKCOL " + url + " -> HTTP " + code);
    }

    @Override
    public void put(String url, File localFile, String contentType) {
        try {
            byte[] bytes = Files.readAllBytes(localFile.toPath());
            HttpRequest.Builder b = request(url, -1);
            b.header("Content-Type", contentType == null ? "application/octet-stream" : contentType);
            b.method("PUT", HttpRequest.BodyPublishers.ofByteArray(bytes));
            int code = client.send(b.build(), HttpResponse.BodyHandlers.ofString()).statusCode();
            if (!(code >= 200 && code < 300)) throw new IllegalStateException("WebDAV PUT " + url + " -> HTTP " + code);
        } catch (IOException e) {
            throw new IllegalStateException("WebDAV PUT 失败：" + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("WebDAV PUT 被中断", e);
        }
    }

    @Override
    public InputStream get(String url) {
        try {
            HttpRequest.Builder b = request(url, -1);
            b.GET();
            HttpResponse<byte[]> resp = client.send(b.build(), HttpResponse.BodyHandlers.ofByteArray());
            int code = resp.statusCode();
            if (!(code >= 200 && code < 300)) throw new IllegalStateException("WebDAV GET " + url + " -> HTTP " + code);
            return new ByteArrayInputStream(resp.body());
        } catch (IOException e) {
            throw new IllegalStateException("WebDAV GET 失败：" + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("WebDAV GET 被中断", e);
        }
    }

    private HttpResponse<String> send(String method, String url, String body, int depth) {
        try {
            HttpRequest.Builder b = request(url, depth);
            if (body == null) {
                b.method(method, HttpRequest.BodyPublishers.noBody());
            } else {
                b.header("Content-Type", "application/xml; charset=utf-8");
                b.method(method, HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
            }
            return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new IllegalStateException("WebDAV " + method + " " + url + " 失败：" + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("WebDAV " + method + " 被中断", e);
        }
    }

    private HttpRequest.Builder request(String url, int depth) {
        HttpRequest.Builder b = HttpRequest.newBuilder(toUri(url))
                .timeout(Duration.ofSeconds(30))
                .header("Accept", "*/*");
        if (depth >= 0) b.header("Depth", String.valueOf(depth));
        if (!username.isEmpty() || !password.isEmpty()) {
            String token = Base64.getEncoder().encodeToString(
                    (username + ":" + password).getBytes(StandardCharsets.UTF_8));
            b.header("Authorization", "Basic " + token);
        }
        return b;
    }

    /** 允许中文/空格等非 ASCII；URI.create 对它们会抛 IllegalArgumentException */
    private static URI toUri(String url) {
        String s = url == null ? "" : url.trim();
        try {
            return URI.create(s);
        } catch (IllegalArgumentException e) {
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < s.length(); i++) {
                char ch = s.charAt(i);
                if (ch == ' ') {
                    out.append("%20");
                } else if (ch > 127) {
                    for (byte bt : String.valueOf(ch).getBytes(StandardCharsets.UTF_8)) {
                        out.append('%').append(String.format("%02X", bt & 0xff));
                    }
                } else {
                    out.append(ch);
                }
            }
            return URI.create(out.toString());
        }
    }

    private static List<DavResource> parse(String xml, String requestUrl) {
        List<DavResource> out = new ArrayList<DavResource>();
        if (xml != null && !xml.trim().isEmpty()) {
            try {
                DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
                f.setNamespaceAware(true);
                try {
                    f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
                    f.setFeature("http://xml.org/sax/features/external-general-entities", false);
                    f.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
                } catch (Exception ignore) {
                    // 老解析器不支持这些 feature 就跳过（只是加固，不影响功能）
                }
                DocumentBuilder db = f.newDocumentBuilder();
                Document doc = db.parse(new InputSource(new StringReader(xml)));
                NodeList responses = doc.getElementsByTagNameNS(DAV, "response");
                for (int i = 0; i < responses.getLength(); i++) {
                    Node n = responses.item(i);
                    if (!(n instanceof Element)) continue;
                    Element r = (Element) n;
                    String href = textOf(r, "href");
                    if (href == null || href.isEmpty()) continue;
                    String path = pathOf(href);
                    boolean dir = href.endsWith("/") || r.getElementsByTagNameNS(DAV, "collection").getLength() > 0;
                    Long len = parseLong(textOf(r, "getcontentlength"));
                    Date modified = parseDate(textOf(r, "getlastmodified"));
                    out.add(new DavResource(nameOf(path), path, dir, len == null ? Long.valueOf(0L) : len,
                            modified == null ? new Date(0L) : modified));
                }
            } catch (Exception e) {
                throw new IllegalStateException("WebDAV XML 解析失败：" + e.getMessage(), e);
            }
        }
        ensureCollectionFirst(out, requestUrl);
        return out;
    }

    /** WebDAV spider 会无条件 remove(0)，首元素必须是请求的集合自己 */
    private static void ensureCollectionFirst(List<DavResource> out, String requestUrl) {
        String reqPath = pathOf(requestUrl);
        String want = normalize(reqPath);
        int idx = -1;
        for (int i = 0; i < out.size(); i++) {
            if (normalize(out.get(i).getPath()).equals(want)) {
                idx = i;
                break;
            }
        }
        if (idx > 0) {
            out.add(0, out.remove(idx));
        } else if (idx < 0) {
            out.add(0, new DavResource("", reqPath, true, Long.valueOf(0L), new Date(0L)));
        }
    }

    private static String normalize(String path) {
        if (path == null || path.isEmpty()) return "/";
        String p = path;
        while (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        return p;
    }

    private static String textOf(Element parent, String localName) {
        NodeList nl = parent.getElementsByTagNameNS(DAV, localName);
        if (nl.getLength() == 0) return null;
        String t = nl.item(0).getTextContent();
        return t == null ? null : t.trim();
    }

    private static String pathOf(String href) {
        String h = href == null ? "" : href.trim();
        try {
            String p = URI.create(h).getPath();
            if (p != null) return p;
        } catch (IllegalArgumentException ignore) {
            // href 里有非法字符就按原样处理
        }
        int q = h.indexOf('?');
        if (q >= 0) h = h.substring(0, q);
        return h;
    }

    private static String nameOf(String path) {
        String p = path == null ? "" : path;
        while (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        int slash = p.lastIndexOf('/');
        String name = slash >= 0 ? p.substring(slash + 1) : p;
        return name;
    }

    private static Long parseLong(String s) {
        if (s == null || s.isEmpty()) return null;
        try {
            return Long.valueOf(Long.parseLong(s.trim()));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static Date parseDate(String s) {
        if (s == null || s.isEmpty()) return null;
        try {
            return Date.from(ZonedDateTime.parse(s.trim(), DateTimeFormatter.RFC_1123_DATE_TIME).toInstant());
        } catch (Exception e) {
            return null;
        }
    }
}
