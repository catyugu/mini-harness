# 输入

[English](README.md) | 中文

浏览器可用的 `@catyugu/mini-harness/input/shared` 契约把用户正文、模型输入和贡献方拥有的具名展示数据分开。[对话](../conversation/README.zh.md)负责草稿身份与投递，[文件上传](../../files/file-upload/README.zh.md)负责文件传输。

## 准备与投递

用户正文最多 200,000 字符。如果正文为空，扩展贡献必须能产生输入。准备时组合用户正文和贡献提供的模型文本，统计输入图像供模型能力检查，并单独保留要给用户显示的原文。此过程不读写文件。

消费方只渲染自己拥有的展示内容。`InputSource` 区分用户、代理、插件和任务提交。`conversation/input-delivered` 事件携带消息身份、已提交条目、来源以及请求和实际使用的模型。
