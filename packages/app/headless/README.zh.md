# 无界面运行

[English](README.md) | 中文

默认的 Headless Profile 新建对话，在前台执行一次提示词。它在基础服务上增加无界面运行条目，停用自动生成标题及需要浏览器审批的终端工具。

```sh
mini-harness headless --model local-provider/my-model --prompt 'Summarize this project.'
mini-harness headless --cwd ./project < prompt.txt
mini-harness headless --help
```

先在共享 Home 配置[提供方](../../model/provider-pi/README.zh.md)。`--model` 选择已配置的提供方和模型，选择成功后 Profile 会记住它。未传 `--prompt` 时，命令从管道读取 UTF-8 直到 EOF。结算后最终回答写入标准输出。错误写入标准错误，退出码为 1。会话服务保留历史。

模块无需激活插件即可声明命令行选项。恢复完成后，插件在 `harness/open` 中等待 Run，然后通过 `harnessLaunch` 请求退出，让 Host 在启动流程结束后关闭 Profile。
