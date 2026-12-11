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

Callback commands receive one `ComposerCommandContext`: the originating scoped `composer`, `scope`, `workspaceId`, lifetime `signal` and `source` form. A view passes its own form to `model.send(form)` and `model.completer(trigger, form)`; callback commands never discover another occurrence through the selected session or document queries. Plain-message submission may omit the form; a callback command reports a localized error without a source. Native named form controls are the public UI invokers: `attachments` is the file input and Models contributes its `model` trigger. A replacement composer can supply these controls, and plugins can document additional names. Domain commands such as `/compact` use the explicit scope and ignore the form.

## Views and extensions

Renderer binds services after commit and injects snapshot selectors, commands and localized text into React views. React owns local interaction state, while the Session and Composer services own business state. The [history contract](src/browser/history-api.tsx) declares the replaceable history renderer, plugin-owned record renderers and message-footer actions. The Composer contract declares command/completion contributions and composition slots. [Session Helper](../session-helper/README.md) implements copy, edit and fork through those public contracts.

Markdown owns its rendering and localization. Plugins own the content and presentation of their records. Conversation provides timeline placement and ordering without interpreting their private payloads.

## Verification

The existing [running workflow](../../../test/browser/running.spec.ts), [message actions](../../../test/browser/message-actions.spec.ts) and [browser rendering](../../../test/browser/rendering.spec.ts) suites cover live synchronization, navigation during commands, draft ownership and view lifetime. Cross-package boundaries are described in [frontend composition](../../../docs/subsystems/frontend.md).

The `conversation.content` factory is shared by normal, empty and embedded conversation occurrences. Its Session scope determines the model lifetime; a root occurrence receives an explicit workspace ID and is keyed by that workspace. `miniComposer.forScope(scope, signal, workspaceId?)` provides commands and snapshots over the same authoritative draft map. The selection facade remains available for global commands. Command definitions have one service owner; a scoped view never registers a second command catalogue. Composer IDs used for completion ARIA are unique to each occurrence.

The layout owner declares `main`, and Conversation owns `main.conversation`, the header/hero/session positions and the composer chain. Optional Approval and Questions plugins supply reactive selectors; the default input is elected at priority -100. An approval match takes priority 20, a question match priority 10. Their resources use the occurrence Session, and neither plugin is imported by the composer. History retains completed timeline prefixes and exposes keyed nodes, separate user/assistant actions, turn tails, command/text interactions and actual Markdown-fence wrappers. Every position is mounted by its declaring owner or a factory; fallback rendering keeps the builtin row under that owner's authority.

Tool records retain the persisted `tool-presentation` namespace and projector plugin identity. Rendering uses the shared `tool.call.toolview` keyed slot and `tool.call.card` factory from `conversation/tool-view`; there is no separate presentation service. Producers provide local status/summary/input/output/action components and localized title/summary metadata on the same contribution. Factory-local failures restore that local's default without losing the card or sibling state. The Questions producer owns its `Ask user` / `询问用户` title; model-facing tool IDs stay unchanged.
