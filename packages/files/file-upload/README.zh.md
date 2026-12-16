# 文件上传

[English](README.md) | 中文

浏览器端 `transferQueue` 使用少量 Worker 发送文件。每次请求以流式传输文件并报告进度；取消会移除排队请求或停止它的 Worker。重试从第一个字节发起新请求。

Host 的 `receive` 将字节流写到私有临时文件，同时核对声明的大小并计算一次摘要。使用方可原子接管完成的文件；释放时会删除未接管的临时文件。`uploadClient` 和 `uploadReceipt` 将不透明的传输凭证绑定到 HTTP 调用方。[附件](../attachments/README.zh.md)使用这套能力，而不是它的依赖。
