# session-selection

[English](README.md) | 中文

拥有单个浏览器内的工作区选择、活动会话和访问期信号。切换访问不会中止对原会话的独立观察。

选择当前工作区不会打断正在访问的会话。新建会话在指定或默认工作区开始一次空白访问；重复新建会更新访问期信号，但保留草稿。删除和目录更新会校正选择，不会在相同位置重复开始访问。

- 仅类型：`@catyugu/mini-harness/session-selection/client` (`SelectionState`, `SelectionPort`)。
- 浏览器：`@catyugu/mini-harness/session-selection/frontend/browser`。
