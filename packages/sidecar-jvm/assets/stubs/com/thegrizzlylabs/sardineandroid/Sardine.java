/*
 * `#941` sardineandroid 最小接口（只保留 Guard dex 实际调用的 6 个方法）。
 * 上游是 interface，dex 里以 `invokeinterface` 调用。
 */
package com.thegrizzlylabs.sardineandroid;

import java.io.File;
import java.io.InputStream;
import java.util.List;

public interface Sardine {
    void setCredentials(String username, String password);

    List<DavResource> list(String url);

    boolean exists(String url);

    void createDirectory(String url);

    void put(String url, File localFile, String contentType);

    InputStream get(String url);
}
