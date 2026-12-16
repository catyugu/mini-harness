# Conversation titles

English | [中文](README.zh.md)

`default-conversation-title` derives a deterministic title from the first committed user input. The separate `conversation-title` entry asks the model selected for that input for a short title. It sends at most 2,000 characters of original text or the first attachment name, without tools, file contents or conversation history. The Web default enables it; Headless disables it.

Stopping a Run does not stop title generation. Disabling the plugin in Settings → Built-in plugins cancels its requests. Re-enabling applies to future first inputs only. Failure leaves the deterministic title intact. [Sessions](../../session/sessions/README.md) prevents late results from overriding manual edits or reviving deleted conversations.
