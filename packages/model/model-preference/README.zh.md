# 模型偏好

[English](README.md) | 中文

`ModelPreference` 提供上次显式选择。其提供方 `harnessModelPreference` 观察 `conversation/input-delivered`。只有用户显式选择且输入已被接受时，才把实际使用的模型存入插件 Config。继承的选择和程序提交的消息不会覆盖偏好。目录变化不清除已保存的选择，[模型选择](../model-selection/README.zh.md)会在调用方作用域内解析它。
