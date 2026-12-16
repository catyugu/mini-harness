# 文件访问

[English](README.md) | 中文

导入 `@catyugu/mini-harness/file-access` 并注入 `harnessFileAccess`。基础条目 `file-access` 使用 Host 的权限提供与 Node 兼容的操作。请在准备好的作用域内解析提供者，不要在列出工具时就固定提供者。

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { fileView } from '@catyugu/mini-harness/file-access';

export async function readProjectFile(ctx: Context, canonicalRoot: string, path: string) {
  const files = fileView(ctx.harnessFileAccess, canonicalRoot);
  return files.readFile(path);
}
```

## 基准目录不是沙箱

`fileView` 从根目录解析相对路径，也接受绝对路径。符号链接和联接点可指向根目录外，普通硬链接文件也可访问。枚举目录会跳过链接。`FileTypeError.kind` 区分目录、不是目录的路径分量和不支持的特殊文件。`resolvePath` 允许路径不存在；要核实存在性，请读取或检查目标。参见[安全说明](../../../SECURITY.zh.md)。

流式读取和列目录用 `explicitFileReader`。`chunks` 在读完或中止时关闭句柄。调用方指定字节限制和取消信号。用 `mkdir` 创建父目录。调用 `writeFile(path, content, create, signal)` 时传入假值可要求文件必须已存在。写入时先同步临时文件、复查目标，再原子发布，不会覆盖并发创建的文件。

可通过[作用域提供者](../../../docs/scoped-providers.zh.md)替换 `FileAccessPort`。[文件工具](../files/README.zh.md)和[文件预览](../file-preview/README.zh.md)各自负责内容及展示限制。
