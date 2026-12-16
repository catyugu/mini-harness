# 输入

[English](README.md) | 中文

浏览器可用的 `@catyugu/mini-harness/input` 契约负责校验用户文本和附件。[对话](../conversation/README.zh.md)管理草稿状态、文件选择器和 `/file`，[会话](../../session/sessions/README.zh.md)保存原始字节。

## 提交附件

```ts
import type { Attachment } from '@catyugu/mini-harness/input';

const attachments: Attachment[] = [{ name: 'note.txt', mimeType: 'text/plain', data: 'aGVsbG8=' }];
```

将 `attachments` 随消息提交。`Attachment` 包含文件名、MIME 类型和规范的 base64 内容。`StoredAttachment` 保留原始名称、规范化 MIME 类型、SHA-256 标识和字节数。`PreparedMessage` 将用户原文与模型输入分开保存。`InputSource` 区分用户、智能体、插件和任务提交的输入。

## 写入前校验

消息最多包含 200,000 个字符和八个附件，单个不超过 6 MiB，合计不超过 12 MiB。空文本必须附带附件。校验文件名和编码，按字节识别 PNG、JPEG、GIF 和 WebP。声称是受支持图像却未通过识别时，返回 `invalid_input`。

准备阶段不写文件，只返回校验后的字节、展示数据和有序的模型附件索引。支持的图像还会成为图像块，其他文件既不内联也不执行。每个 ID 对应会话目录中的上传文件。执行层检查模型能力。`conversation/input-delivered` 携带逻辑消息 ID、已提交条目 ID、来源、请求模型和生效模型。
