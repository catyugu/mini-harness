# HTTP response

English | [中文](README.zh.md)

Use `HttpReply` from `@catyugu/mini-harness/http-response` to return JSON with a custom status or headers from a Host route. A raw handler with a Node response can call `json(response, status, body)` directly. Both use the same JSON serialization and default no-store headers; neither starts a router or registers a service.
