# Conversation Titles

**AI Conversation Titles** is enabled by default in the bundled Profile. Disable it in **Settings → Built-in plugins** to keep deterministic titles.

The independently switchable `default-conversation-title` entry deterministically names a conversation after its first committed user input. The `conversation-title` entry observes that input and sends a short title request to the model selected for that input. It uses up to 2,000 characters of original text or the first attachment name. The request runs in the plugin's Fiber and supplies no tools, attachment content, or conversation history.

Stopping a Run leaves the title request active. Disabling the plugin cancels its outstanding requests. Failed requests are logged and leave the deterministic title in place. [Sessions](../../session/sessions/README.md) retains ownership of the title and enforces manual edits and deletion when the plugin submits a result. Enabling the plugin applies to future first inputs.
