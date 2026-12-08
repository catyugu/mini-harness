# Approval

Approval is an optional Terminal policy plugin. It owns pending requests, decisions, deadlines, per-conversation approval mode and reusable grants. Inject `harnessApprovals` and import the service contract from `mini-harness/approval`. A tool supplies an operation key, source, title and message, then calls `request(sessionId, request, context, execute)`. The key identifies equivalent operations and must be namespaced by the provider. Approval starts the operation synchronously when granted and checks tool admission through the supplied invocation context.

Standard mode asks for confirmation unless an equivalent session grant exists. Automatic mode grants requests without prompting; neither mode overrides tool access. Mode and remembered grants follow Session State fork semantics. Providers own the lifetime of their resources.

The Web plugin contributes a small composer control and a generic approval panel through the existing conversation slots. Pending requests suspend conversation input delivery. Stopping the Run cancels foreground requests. Configure the approval timeout in Plugins → Approval. Disabling Approval cancels pending requests and removes its controls; Terminal remains available without approval prompts, subject to Tool Access. Re-enabling Approval restores the saved modes and grants.
