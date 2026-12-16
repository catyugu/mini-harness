# Pi 模型提供方

[English](README.md) | 中文

基础组合加载一个 `@catyugu/mini-harness/provider-pi/host`。应用级实例默认公开 Pi 原生对话模型目录。局部作用域内的实例只提供显式配置的连接。其他[模型插件](../models/README.zh.md)不依赖 Pi。

## 配置连接

在 `providers` 下只填写原生覆盖项和自定义连接。映射键既是提供方身份，也是凭据命名空间：

```yaml
- id: pi
  config:
    providers:
      deepseek:
        enabled: false
      openai:
        baseUrl: https://example.com/v1
      local:
        name: Local API
        api: openai-completions
        baseUrl: http://127.0.0.1:8000/v1
        apiKeyEnv: LOCAL_API_KEY
        models:
          - id: local-model
            name: Local model
            input: [text]
            thinkingLevels: { off: null, low: low, max: ultra }
            contextWindow: 32768
            maxTokens: 4096
```

省略 `models` 会继承原生模型，显式空数组则不发布模型。使用 `templateId` 保留原生协议和元数据。独立模型采用连接协议，混合协议的原生目录需要受支持的兼容协议。`compat` 和 `cost` 遵循 Pi 的 Schema。

省略 `thinkingLevels` 时继承模板；独立模型默认没有显式选项。映射会替换全部等级。用 `{}` 取消选项，`{ high: deep }` 只公开高档，`off: null` 表示原生关闭行为。`max: ultra` 等字符串用于映射协议值。关闭或未指定等级时不向 Pi 传入推理选项。远端是否支持需要实际请求验证。

## 修改连接并保留凭据

“设置 → 模型”通过 `provider-admin` 编辑连接。每次保存都在 Profile 事务中核对该提供方的配置版本。版本冲突会拒绝过期修改，不覆盖其他连接、私有引用或请求头表达式。恢复原生设置会移除覆盖。只有变化的注册项被替换，其他请求继续执行。卸载 Pi 会移除其管理界面并取消认证任务，不会移除通用目录。

发现操作只改变草稿。新输入的密钥优先。已保存的自定义 API 密钥可以用于测试修改后的端点；环境凭据与原生凭据仅用于已保存的连接。通用列表接口不会收到 OAuth 凭据。列举操作复用正在进行的认证工作，拒绝混用不同版本。

秘密值存放在 `.credentials.yaml` 的 `llm-pi-ai/<provider-id>` 下。留空密钥会保留已保存的值。停用原生提供方不移除凭据。删除自定义连接后，仅当没有已配置的 Pi 实例仍引用该 ID 时才删除凭据。Profile 与凭据分开提交：清理出错应报告错误，重新加载后再试，不要假定配置已回滚。
