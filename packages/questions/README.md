# Questions

Questions lets trusted plugins ask a user for a batch of answers. The service owns persistent events, deadlines, validation and waiting. Each producer controls where a question appears and how its answer reaches an agent.

| Entry            | Responsibility                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `questions`      | Provides `harnessQuestions` and owns the Session Log projection.                            |
| `question-tools` | Registers the Web Profile's default model tools and handles Run, Inbox and branch behavior. |
| `questions-web`  | Publishes the authenticated session question API and browser data service.                  |
| `questions-view` | Contributes question panels and tool history renderers.                                     |

## Service and persistence

Inject `harnessQuestions` and use the [public contract](src/shared/api.ts) from `mini-harness/questions`. `open` derives the producer from the caller's Cordis Loader entry. Set `origin` to the actual session and history entry, and set `presentation` to the session where the user will see the request. Optional JSON metadata belongs to the producer and is available in the authenticated Web projection.

The `questions` namespace stores one session-scoped `question.opened` event followed by at most one `question.answered` or `question.closed` event. Answer and close calls return the committed terminal event, including when a prior decision won the race. The server checks the absolute deadline before accepting a decision. A batch needs a valid answer or an explicit skip for each question. Custom text replaces a single selection and can accompany a multiple selection.

Call `wait` with the producer's execution signal. Cancelling the wait leaves the request open. The producer can then close it or let the user reply later. Use `subscribe` for runtime notifications and `list` to recover from persisted events. Listeners run after commit, and their disposer belongs to the subscriber's Fiber.

To use a custom tool or route a child's question to its root session, disable `question-tools` and register a tool through `harnessTools`. Call `open` from that plugin with the child's origin and the root's presentation ID. The same Web view can show the request. The producer can await the terminal event or send it using the application's Inbox, and owns any policy for waking the child, forwarding to the parent or handling a branch change.

## Default tools

`ask_user_question` is available to root sessions in the Web Profile, including in Read-only mode. It waits in the current Run by default and uses a 300-second deadline. A non-blocking request returns its ID immediately. An answer or refusal is sent as Inbox steering with that request's stable delivery ID, including after the original Run ends. Inbox replies include the question text and selected option labels so the agent can read the answer after compaction. The Inbox respects Stop and wakes a later Run when unpaused. If the Inbox cannot accept a saved answer, the tool logs the failure and retries on Inbox changes or startup. `close_question` can end a non-blocking request from the same session and tool producer.

Switching to a branch that excludes the question's Assistant node closes the pending request. Context compaction preserves ancestry. Forks and newly spawned sessions start with their own empty question state. On restart, overdue requests expire and unfinished blocking calls close as interrupted. Explicitly disabling a service or the default tools closes its pending requests. Normal application shutdown preserves records for recovery.

## Web

The API serves the projection at `GET /api/sessions/:id/questions`. Send `{ answers }` to `POST /api/sessions/:id/questions/:requestId/answer` or use the matching `/decline` endpoint to refuse the batch. Projection invalidations use the common change feed. Drafts and question pagination are local to the browser service. The [DisclosureStack](../ui/ui-primitives/README.md) owns which composer panel is expanded. Terminal owns its approvals.

The [system tests](../../test/system/questions.test.ts) cover the durable service and tool integration. The [browser test](../../test/browser/questions.spec.ts) covers draft preservation and coexistence with an approval.
