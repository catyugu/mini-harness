# 模型选择

[English](README.md) | 中文

`@catyugu/mini-harness/model-selection` 导出可替换的 `harnessModelSelection` 策略。默认策略依次考虑显式输入、当前分支选择和应用最近偏好。显式指定未知模型时会报错，不会静默切换。

调用方传入当前作用域的只读 `{ models, recent }`、请求选项和分支选择。策略返回绑定与思考等级，或说明不可用的原因。策略不接收 Cordis Context。准入、消息交付和会话事件共用这套策略。替代实现可在自己的初始化阶段取得额外依赖。

通过 `@catyugu/mini-harness/model-selection/shared` 可使用默认候选与思考等级规则，而不加载 Host 插件。省略 `thinkingLevel` 会继承分支上仍受支持的等级。传入 `null` 恢复提供方默认值。所有显式等级，包括 `off`，都必须出现在 `thinkingLevels` 中。
