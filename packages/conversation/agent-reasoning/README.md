# Agent reasoning

Publishes live and committed reasoning records and renders them in conversation history. The server and browser entries share one plugin locale.

The browser record owns its disclosure and the session-scoped `conversation.chat.reasoning.body` slot, passing `rawSource`, display `source` and `running`. Its default body delegates to the root `conversation.chat.reasoning.content` factory. That shared content accepts text directly; callers do not need to construct a reasoning record or Session. Final content and live text streams remain interpreted only by this producer.
