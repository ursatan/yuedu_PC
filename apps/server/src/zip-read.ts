/**
 * 兼容层：`#891` D-S2 起 zip 读取器已提升到 `@yuedu/core`，
 * 服务端与 JVM 侧车共用同一份实现（避免第二次分叉）。
 */
export { readZip, safeEntryPath } from '@yuedu/core';
export type { ZipEntry, ZipReadResult } from '@yuedu/core';
