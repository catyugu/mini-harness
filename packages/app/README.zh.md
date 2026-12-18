# 启动 Profile

[English](README.md) | 中文

Host 负责进程，Profile 决定加载哪些插件。Web 和 Headless 是使用这套组合的两种方式，共用同一套插件机制。

| 子包                              | 职责                                                 |
| --------------------------------- | ---------------------------------------------------- |
| [host](host/README.zh.md)         | 登记各个实例，协调离线维护、状态查询和关停。         |
| [profile](profile/README.zh.md)   | 准备 npm 工程，解析声明，启动或关闭 Cordis 依赖图。  |
| [web-app](web-app/README.zh.md)   | 启动监听，提供浏览器资源并发布已激活条目的配套前端。 |
| [headless](headless/README.zh.md) | 在前台运行一次提示，无需浏览器。                     |

- [environment](environment/README.zh.md): Home 与工作目录身份.
- [frontend-contribution](frontend-contribution/README.zh.md): 在一个 Fiber 的生命周期内贡献浏览器插件.
- [module-resolution](module-resolution/README.zh.md): 从声明模块解析 ESM.
