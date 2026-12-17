# HTTP 响应

[English](README.md) | 中文

Host 路由若要自定义 JSON 的状态码或响应头，可返回 `@catyugu/mini-harness/http-response` 的 `HttpReply`。直接处理 Node 响应的原始路由可调用 `json(response, status, body)`。两者使用相同的 JSON 序列化方式和默认禁止缓存的响应头，不会启动路由或注册服务。
