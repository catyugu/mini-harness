# Markdown

Markdown owns GFM parsing, sanitization, mathematical notation, incremental block identity and the localization of its controls. The `miniMarkdown.View` component receives `text`, optional `streaming` and stream `revision`, optional `linkIcon`, an optional `Fence` component, and optional `labels` overrides. Omitted labels follow the current Markdown locale, including after a language change. History, checkpoints and file preview render this same view. Locale binding and copy feedback stay in the Markdown owner.

Streaming normalizes chunk boundaries, retains immutable completed blocks and re-parses only the open two-block tail. The React tree retains completed block keys and DOM nodes as more chunks arrive. Final rendering resolves complete GFM and KaTeX with untrusted capabilities disabled. Sanitization permits a limited element/attribute set, restricts task-list inputs to disabled checkboxes, removes unsafe links and class names, and keeps generated KaTeX output separate from user HTML.

`Fence` receives the language, code and default code surface for each actual fence, including nested fences. Conversation supplies its scoped `conversation.chat.markdown.fence` HOC through the `conversation.chat.markdown` factory. This uses the same React tree and lifecycle as the message; no portal, detached subtree or additional root is created. Copy actions reuse the shared action control.

The existing browser rendering test checks frozen heading/code nodes across chunk boundaries, CRLF handling, safe markup, actual fence wrapping, live localization and disposal. The full history workflow covers final mathematical notation, tool records, links, mobile overflow and checkpoints.
