# 文件上传

[English](README.md) | 中文

浏览器端 `transferQueue` 使用少量 Worker 发送文件。每次请求以流式传输文件并报告进度；取消会移除排队请求或停止它的 Worker。重试从第一个字节发起新请求。

Host 的 `receive` 流式写入独占创建的文件，同时核对声明的大小并计算摘要。调用方拥有私有暂存路径及其生命周期，并负责接管或删除文件。[附件](../../attachments/attachments/README.zh.md)使用这套能力，而不是它的依赖。
