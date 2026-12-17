# Skills

English | [中文](README.zh.md)

A skill is a directory containing `SKILL.md`, not a Cordis plugin. With `skills` enabled, put this file in a directory named `review-changes`:

```markdown
---
name: review-changes
description: Review a proposed change against the project conventions.
---

Read the affected interfaces and report concrete correctness or maintenance issues.
```

Invoke `/skill:review-changes` in a user message or choose it from the composer. Discovery lists names and descriptions. Explicit invocation and `load_skill` load the full instructions and report the absolute file and parent directory for relative resources. The original input remains visible in history. Only user input triggers expansion in `runs/prepare-input`.

## Discovery order

Later roots override earlier names. Unbound conversations skip the last two.

1. `~/.agents/skills`
2. `<application-home>/skills`
3. `<working-directory>/.agents/skills`
4. `<working-directory>/.mini-harness/skills`

`MINI_HARNESS_HOME` changes only the application root. Each list or load discovers files again. Supply a description and an optional lowercase name with digits and single hyphens; the directory supplies the fallback name. Reads are limited to 128 KiB. Traversal is bounded and follows directory links with cycle detection; invalid, oversized, changed and hard-linked files are ignored.

The `skills-web` adapter checks workspace membership for `/api/workspaces/:id/skills`. The `ui-skills` companion cancels obsolete picker requests. A different loader can contribute its own prompt, input hook and tool through [Agent](../../agent/agent/README.md).
