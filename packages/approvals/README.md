# Approvals

Approvals owns pending user confirmations and their resolution. It binds requests to a conversation, the requesting plugin's lifetime and the supplied execution signal. The operation itself remains owned by the caller.

## Public API and usage

Import [`mini-harness/approvals`](src/server/api.ts), inject `harnessApprovalRequests`, and request confirmation before performing the operation:

```ts
// Inside an injected plugin, with an existing session and operation signal:
await ctx.harnessApprovalRequests.request(
  sessionId,
  { title: 'Save note', message: 'Write this note to the workspace?', choices: ['deny', 'once'] },
  signal,
);
// Perform the operation after the promise resolves.
```

The caller declares the offered `choices`. `once` and `deny` are required; `session` is optional. Resolution returns `once`, `session`, or `fullAccess` (an explicit Full access selection released an opted-in request). Denial and expiration reject with `ApprovalDenied`; cancellation rejects with an abort error. Session authorization belongs to the requesting plugin: Approvals does not remember successful grants or match operations. The decision endpoint accepts `{ id, choice }` and rejects choices not offered by that request.

The optional prompt `context` and an execution scope object identify an operation for repeated-denial handling. Tools pass `ToolContext.executionScope`, shared by a Run's foreground and independently started tools. `followFullAccess` defaults to false: callers explicitly choose whether a later Full access selection may release their pending request. Calling the API does not itself skip confirmation merely because a conversation already has Full access.

## Ownership and lifetime

The service derives plugin identity from the caller's Entry/Fiber and validates the session. A pending request follows the supplied signal and caller Fiber. Session deletion and approvals disposal release outstanding requests.

Pending requests expire after five minutes by default. A caller can supply `timeoutMs` in its prompt. An identical denied or expired operation with the same session, plugin, context and message is rejected within the same execution scope without opening another prompt. Its weakly keyed denial record lives as long as the scope, including independent work that outlives its originating Run.

Approvals owns the decision endpoint and listens for explicit Sessions permission settings to release requests that opt in to Full access. Operation plugins use `harnessApprovalRequests`; Conversation does not depend on the decision service.

## Composition and UI

The base Profile's `core:approvals` entry requires Sessions and change notifications. HTTP routes are installed when Transport routing is present. The same entry owns its browser projection and renders panels in [Conversation](../conversation/README.md)'s `conversation.user-requests` list outlet when available. Its projection also supplies the conversation status contribution, independent of the session list.

There is no approval configuration schema or durable request queue. Restart does not recreate pending confirmations. Approval is an optional operation decision; tool policy and process execution remain separate contracts.

## Verification

[Task notes](../../docs/examples/task-notes/plugin.ts) demonstrates an installed plugin using the same interface. See [transport](../../docs/subsystems/transport.md) and the [package index](../../docs/packages.md).
