# Execution

Conversation Execution writes accepted inputs to the Session Log Inbox, schedules exclusive Runs through Tasks, and publishes replay. The Task ID is the Run ID. Browser observation has its own lifetime.

Agent executes a model turn and delegates tool calls to Tools. It emits native execution events and does not own conversation context or display records. The default conversation strategy supplies context through `prepare` and commits results through Sessions. The Run scope provides a record publisher. A plugin can stream records there and commit its own displays through Sessions. Reasoning uses Agent events only to bind its display atomically to an assistant message. Tools validates arguments and invokes the owning Cordis Fiber. Ordinary tool calls use Promises and honor the Run signal. Tools closes each model tool call with a result, including skipped or interrupted calls. History records actual completed results and unknown effects are left unretried.

Conversation Execution admits inputs and projects the transcript. The default execution strategy calls Agent and uses the scoped model and tool policies. Web routes and browser renderers consume those contracts through their own entries.

Background submits eligible tools to Tasks under the tool provider's Fiber and owns their output and history. Subagents initializes a child through Sessions with its first ordinary Inbox input and admits it through Conversation Execution. For a fork, it uses the committed history boundary before the active assistant tool-call batch. Each plugin resolves its management targets and can use the enclosing execution's cooperative wait to yield pool capacity while keeping its exclusive conversation lane. See [Background](../../packages/background/README.md) and [Subagents](../../packages/subagents/README.md).

[Terminal](../../packages/system/terminal/README.md) owns persistent terminals scoped to their conversation. Their native lifetimes belong to [Process](../../packages/system/process/README.md). Terminal operations use ordinary Tools. A Run can end while its conversation terminals continue.

Interrupt durably accepts input, requests cancellation of the current Run and starts its replacement after settlement. Stop pauses automatic admission before cancelling the identified Run. Queue waits for the current Run to end, and Steer uses model and tool boundaries. See [Conversation Execution](../../packages/conversation/conversation-execution/README.md) for the API and delivery modes.

Branch selection uses the existing conversation lane and requires an idle session with no pending Inbox deliveries. Revision drafts remain editable during execution; submitting a revision settles the existing Run before branching. An independent fork may read any committed history position while the source continues running.

On restart, Conversation Execution and Background mark their unfinished executions interrupted. Pending Inbox messages and session events can start fresh Runs unless the session is paused. Reporting plugins use stable event identities to deduplicate completion delivery. Conversation deletion drains resources for the whole requested subtree before removing its logs.
