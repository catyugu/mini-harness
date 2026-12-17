# 技能

[English](README.md) | 中文

技能是包含 `SKILL.md` 的目录，不是 Cordis 插件。启用 `skills` 后，在名为 `review-changes` 的目录里放入以下文件：

```markdown
---
name: review-changes
description: Review a proposed change against the project conventions.
---

Read the affected interfaces and report concrete correctness or maintenance issues.
```

在用户消息中输入 `/skill:review-changes` 或在输入框选择。发现阶段仅列名称和简介。显式调用和 `load_skill` 会加载完整指令，给出文件及父目录的绝对路径，方便定位相对资源。历史仍显示原始输入。只有用户输入会在 `runs/prepare-input` 中触发展开。

## 发现顺序

同名时后面的目录优先。未绑定工作区的对话跳过最后两项。

1. `~/.agents/skills`
2. `<application-home>/skills`
3. `<working-directory>/.agents/skills`
4. `<working-directory>/.mini-harness/skills`

`MINI_HARNESS_HOME` 只改变应用目录。每次列举或加载都会重新发现文件。简介必填，名称可省略，此时用目录名；可用小写字母、数字和单个连字符。读取上限为 128 KiB。遍历有范围限制，跟随目录链接时会识别循环，忽略无效、超限、发生变化或带硬链接的文件。

`skills-web` 适配器为 `/api/workspaces/:id/skills` 校验工作区归属。`ui-skills` 配套界面会取消已过期的选择器请求。其他加载器可通过 [Agent](../../agent/agent/README.zh.md) 提供自己的提示词、输入钩子和工具。
