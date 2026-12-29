# 包索引

[English](packages.md) | 中文

通过这些链接查找行为归属。源码分组不是公开导入路径。要核对准确声明，请在[文档工具](../packages/documentation/README.zh.md)中打开 `modules`。组合和运行时边界见[架构](architecture.zh.md)。

按源码目录浏览：[profile](../packages/profile/README.zh.md), [context](../packages/context/README.zh.md), [agent](../packages/agent/README.zh.md)、[app](../packages/app/README.zh.md)、[attachments](../packages/attachments/README.zh.md)、[client](../packages/client/README.zh.md)、[conversation](../packages/conversation/README.zh.md)、[files](../packages/files/README.zh.md)、[model](../packages/model/README.zh.md)、[plugins](../packages/plugins/README.zh.md)、[session](../packages/session/README.zh.md)、[approval](../packages/approval/README.zh.md)、[background](../packages/background/README.zh.md)、[process](../packages/process/README.zh.md)、[skills](../packages/skills/README.zh.md)、[terminal](../packages/terminal/README.zh.md)、[tools](../packages/tools/README.zh.md)、[workspaces](../packages/workspaces/README.zh.md)、[tooling](../packages/tooling/README.zh.md)。

## Profile 与平台

- [profile](../packages/profile/profile/README.zh.md): 独立 pnpm Profile 启动，运行时解析宿主公开导出
- [host](../packages/app/host/README.zh.md): 实例身份、启动准入和进程控制
- [headless](../packages/app/headless/README.zh.md): 单次提示命令行
- [web-app](../packages/app/web-app/README.zh.md): 监听、浏览器引导和发布
- [plugin-manager](../packages/plugins/plugin-manager/README.zh.md): 插件目录和控制项
- [scopes](../packages/plugins/scopes/README.zh.md): 资源标识和绑定
- [plugin-data](../packages/plugins/plugin-data/README.zh.md): 条目所属存储和凭据
- [platform](../packages/platform/README.zh.md): 路径、存储和 Host 机制
- [settings](../packages/settings/README.zh.md): 版本化编辑和设置视图
- [documentation](../packages/documentation/README.zh.md): 安装版本的指南和声明
- [inspect](../packages/inspect/README.zh.md): 已安装包、条目状态及公开配置结构
- [test-support](../packages/test-support/README.zh.md)：隔离的 Cordis 测试、临时 Profile、本地模拟模型和会话工具

## 执行

- [tasks](../packages/tasks/README.zh.md): 调度和任务句柄
- [agent](../packages/agent/agent/README.zh.md): 模型轮次和执行事件
- [prompt](../packages/agent/prompt/README.zh.md): 作用域提示词组装
- [prompt-defaults](../packages/agent/prompt-defaults/README.zh.md): 默认指令
- [tools](../packages/tools/tools/README.zh.md): 按作用域注册和调用工具
- [background](../packages/background/background/README.zh.md): 独立工具任务
- [subagents](../packages/subagents/README.zh.md): 子会话和委派
- [auto-continue](../packages/auto-continue/README.zh.md): 恢复和有界后续工作
- [context-management](../packages/context/context-management/README.zh.md): 请求预算和压缩
- [questions](../packages/questions/README.zh.md): 提问、等待和延迟回答

## 模型集成

- [llm](../packages/model/llm/README.zh.md): 协议和适配器
- [models](../packages/model/models/README.zh.md): 模型目录
- [provider-pi](../packages/model/provider-pi/README.zh.md): Pi 连接和管理
- [model-selection](../packages/model/model-selection/README.zh.md): 模型选择策略
- [model-preference](../packages/model/model-preference/README.zh.md): 最近显式选择的模型
- [model-audit](../packages/model/model-audit/README.zh.md): 模型请求重放

## 对话与持久化

- [sessions](../packages/session/sessions/README.zh.md): 身份、分支和删除
- [session-fs](../packages/session/session-fs/README.zh.md): 文件系统持久化
- [conversation](../packages/conversation/conversation/README.zh.md): 收件箱、Run 策略和浏览器会话模型
- [input](../packages/conversation/input/README.zh.md): 消息准备与展示数据
- [sending-mode](../packages/conversation/sending-mode/README.zh.md): 默认投递模式
- [ai-session-title](../packages/session/ai-session-title/README.zh.md): 初始标题和生成标题
- [agent-reasoning](../packages/agent/agent-reasoning/README.zh.md): 推理记录和渲染
- [tool-policy](../packages/tools/tool-policy/README.zh.md): 工具权限
- [message-actions](../packages/conversation/message-actions/README.zh.md): 复制、编辑和分叉

## 工作区与操作系统

- [workspaces](../packages/workspaces/workspaces/README.zh.md): 已注册的根目录和作用域
- [file-access](../packages/files/file-access/README.zh.md): 文件系统操作
- [files](../packages/files/files/README.zh.md): 智能体文件工具和浏览器目录树
- [attachments](../packages/attachments/README.zh.md)：共享原件、上传草稿与历史访问
- [file-upload](../packages/files/file-upload/README.zh.md)：独立流式上传
- [file-preview](../packages/files/file-preview/README.zh.md): 预览和下载
- [client-file-preview](../packages/files/client-file-preview/README.zh.md): 可替换的浏览器文件预览与目录导航
- [git-diff](../packages/git-diff/README.zh.md): 只读更改检查
- [skills](../packages/skills/skills/README.zh.md): 指令发现和加载
- [process](../packages/process/process/README.zh.md): 进程和伪终端生命周期
- [terminal](../packages/terminal/terminal/README.zh.md): 命令和持久终端
- [approval](../packages/approval/approval/README.zh.md): 审批请求和授权

## 浏览器与传输

- [transport](../packages/transport/README.zh.md): 路由、认证调用和变化通知
- [ui-runtime](../packages/client/ui-runtime/README.zh.md): 可观察源、投影和资源
- [ui-slots](../packages/client/ui-slots/README.zh.md): 注册、选择和渲染
- [ui-layout](../packages/client/ui-layout/README.zh.md): 页面、标签页和对话框
- [ui-primitives](../packages/client/ui-primitives/README.zh.md): 共享控件和内容
- [locale](../packages/locale/README.zh.md): 词典和语言偏好
- [ui-theme](../packages/ui-theme/README.zh.md): 视觉变量和外观
- [tool-presentation](../packages/tool-presentation/README.zh.md): 工具卡片和渲染分派
