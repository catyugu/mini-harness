# Client Conversation

Client Conversation owns Session mirrors, catalog state, selection, drafts and the default conversation views. The server [Conversation](../../conversation/conversation/README.md) owns durable admission, delivery and execution. The `conversation-services` Client entry supplies browser services independently of the `conversation` views, so replacing a renderer preserves their state.

## Session ownership

[`miniSessions`](src/browser/session-data/api.ts) keeps one identity-stable model per retained Session ID. `acquire(id, consumerSignal)` retains it for a view or plugin; aborting that signal releases only that consumer. Commands retain their own reference and operation lock until they settle. Navigating away cannot cancel an initiated command or permit a second view to bypass its lock. Session removal and service disposal revoke the model and its requests.

Each model opens one snapshot and ordered delta connection. Submission joins its initial readiness rather than restarting synchronization. The model applies the server's shared reducer, reconnects from its epoch and sequence, and obtains a new snapshot for a missing range. Releasing the last view and command closes browser synchronization without stopping server execution.

`miniSessions.current` provides the shared current-visit identity, model, snapshot and cancellation signal. Selection owns only selected IDs. Feature plugins follow this identity with their own resource providers; they do not copy the Session model or rebuild selection listeners. A plugin observing another Session can explicitly acquire it. The catalog remains a separate lightweight projection of the same server summary and stores viewed terminal-result identities for unread display.

## Commands and drafts

The Session model owns submission targets and concurrency for submit, revise, retry, cancel, queue removal and fork. Accepted Message IDs remain available for idempotent retries after a lost response, including after model release. The service creates a new Session and first input through the server initialization command.

Command completion does not take a departed view back to its source Session. Feedback is limited to the originating visit, so a delayed failure cannot appear in another conversation.

[`miniComposer`](src/browser/composer-api.ts) owns text, attachments, cursor, model options and per-target drafts. It clears only the submitted draft after acceptance; later edits and other drafts survive an outstanding request. Preparation and submission errors belong to that originating draft. Editing loads original attachments under the action's lifetime. Delivery mode belongs to Sending Mode's Config, and input admission and model validation belong to the server.

## Views and extensions

Renderer binds services after commit and injects snapshot selectors, commands and localized text into React views. React owns local interaction state, while the Session and Composer services own business state. The [history contract](src/browser/history-api.tsx) declares the replaceable history renderer, plugin-owned record views and message-footer actions. Tool records dispatch through the ordinary keyed `conversation.tool-view` slot. Tool plugins register by tool name and may render the reusable `conversation.tool-card` factory with occurrence-local summary, status, input and output components. Each local component receives the default content as `children`; returning it preserves the generic presentation, while returning `null` hides it. The tool label registry (`miniToolLabels`) is independent of rendering and supplies text labels to background work. The Composer contract declares command/completion contributions and composition slots. [Session Helper](../session-helper/README.md) implements copy, edit and fork through those public contracts.

The default conversation entry contributes the `main` seat and the `header.title` seat. A Profile that disables that entry and supplies a replacement conversation view also owns the title: the replacement contributes `header.title` when it wants a title, and without a contribution the title element is absent rather than a layout default.

Markdown owns its rendering and localization. Plugins own the content and presentation of their records. Conversation provides timeline placement and ordering without interpreting their private payloads.

## Verification

The existing [running workflow](../../../test/browser/running.spec.ts), [message actions](../../../test/browser/message-actions.spec.ts) and [browser rendering](../../../test/browser/rendering.spec.ts) suites cover live synchronization, navigation during commands, draft ownership and view lifetime. Cross-package boundaries are described in [frontend composition](../../../docs/subsystems/frontend.md).
