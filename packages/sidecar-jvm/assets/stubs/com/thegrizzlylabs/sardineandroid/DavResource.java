/*
 * `#941` WebDAV 站点（Guard 明文 dex）依赖 `com.thegrizzlylabs.sardineandroid`，
 * 该库只发布在已停服的 JCenter（AAR），Maven Central 不存在，无法按 libs 下载。
 *
 * 这里按**实际用到的 API** 提供等价最小实现（PROPFIND 列目录 + GET 取流），
 * 类名/签名与上游一致，字节码直接可链接。DavResource 在 dex 里以 `invokevirtual`
 * 调用（上游是 class 而非 interface），因此这里也必须是 class。
 */
package com.thegrizzlylabs.sardineandroid;

import java.util.Date;

/** WebDAV 资源（等价子集：名称 / 路径 / 是否目录 / 大小 / 修改时间） */
public class DavResource {
    private final String name;
    private final String path;
    private final boolean directory;
    private final Long contentLength;
    private final Date modified;

    public DavResource(String name, String path, boolean directory, Long contentLength, Date modified) {
        this.name = name == null ? "" : name;
        this.path = path == null ? "" : path;
        this.directory = directory;
        this.contentLength = contentLength;
        this.modified = modified;
    }

    public String getName() {
        return name;
    }

    public String getPath() {
        return path;
    }

    public boolean isDirectory() {
        return directory;
    }

    public Long getContentLength() {
        return contentLength;
    }

    public Date getModified() {
        return modified;
    }

    @Override
    public String toString() {
        return path;
    }
}
