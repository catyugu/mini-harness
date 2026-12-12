# Client Conversation

Client Conversation owns Session mirrors, catalog state, selection, drafts and the default conversation views. The server [Conversation](../../conversation/conversation/README.md) owns durable admission, delivery and execution. The `conversation-services` Client entry supplies browser services independently of the `conversation` views, so replacing a renderer preserves their state.

## Session ownership

[`miniSessions`](src/browser/session-data/api.ts) keeps one identity-stable model per retained Session ID. `acquire(id, consumerSignal)` retains it for a view or plugin; aborting that signal releases only that consumer. Commands retain their own reference and operation lock until they settle. Navigating away cannot cancel an initiated command or permit a second view to bypass its lock. Session removal and service disposal revoke the model and its requests.

Each model opens one snapshot and ordered delta connection. Submission joins its initial readiness rather than restarting synchronization. The model applies the server's shared reducer, reconnects from its epoch and sequence, and obtains a new snapshot for a missing range. Releasing the last view and command closes browser synchronization without stopping server execution.

`miniSessions.current` provides the shared current-visit identity, model, snapshot and cancellation signal. Selection owns only selected IDs. The selected application visit uses this identity. Scoped rendered views receive `sessionId` and use the passive `miniSessions.source(sessionId)`; its subscriptions retain that addressed model. Independent areas do not fall back to the global selection. A plugin command may explicitly acquire a Session through settlement. The catalog remains a separate lightweight projection of the same server summary and stores viewed terminal-result identities for unread display.

## Commands and drafts

The Session model owns submission targets and concurrency for submit, revise, retry, cancel, queue removal and fork. Accepted Message IDs remain available for idempotent retries after a lost response, including after model release. The service creates a new Session and first input through the server initialization command.

Command completion does not take a departed view back to its source Session. Feedback is limited to the originating visit, so a delayed failure cannot appear in another conversation.

[`miniComposer`](src/browser/composer-api.ts) owns text, attachments, cursor, model options and per-target drafts. It assigns each draft attachment a stable UUID which File Preview consumes directly, without a second identity registry. It clears only the submitted draft after acceptance; later edits and other drafts survive an outstanding request. Preparation and submission errors belong to that originating draft. Editing loads original attachments under the action's lifetime. Delivery mode belongs to Sending Mode's Config, and input admission and model validation belong to the server.

## Views and extensions

Registration options inject passive snapshot sources, commands and locale into React views. React owns local interaction state, while Session and Composer services own business state. The [history contract](src/browser/history-api.tsx) declares session-scoped history, keyed record views and message-footer actions. [UI Tool](../ui-tool/README.md) owns tool-record rendering, the keyed `conversation.tool-view` dispatch and its ordinary `ToolCard` fallback. Tool plugins compose specialized content through that public presentation library, while Conversation owns timeline placement and ordering. Background work presents its authoritative task name, state, arguments and output directly. Composer declares command/completion contributions and composition slots. [Session Helper](../session-helper/README.md) implements copy, edit and fork through those contracts.

The default conversation entry contributes the `main` seat and the `header.title` seat. A Profile that disables that entry and supplies a replacement conversation view also owns the title: the replacement contributes `header.title` when it wants a title, and without a contribution the title element is absent rather than a layout default.

MarkdownText receives content, streaming state and localized labels as plain props. Plugins own the content and presentation of their records. Conversation provides timeline placement and ordering without interpreting their private payloads.

## Verification

The existing [running workflow](../../../test/browser/running.spec.ts), [message actions](../../../test/browser/message-actions.spec.ts) and [browser rendering](../../../test/browser/rendering.spec.ts) suites cover live synchronization, navigation during commands, draft ownership and view lifetime. Cross-package boundaries are described in [frontend composition](../../../docs/subsystems/frontend.md).
