# Agent Note: Maintenance queue

Status: active
Date: 2026-12-11

## Delivered

- Default workspace under the application home: a fresh home registers `<application home>/default-workspace`, `--cwd` no longer registers a workspace, and file views no longer exclude the harness's own state.
- Removed the `harnessToolProtocol` extension point: production source 34,687 to 34,661 non-blank lines, and 36,588 to 36,560 by the repository's own all-lines gate.

## Reverted

- Test and CI throughput (#181) at the user's request: the single build artifact, the raised Node and browser concurrency, the virtual-time rewrites and the documentation that described them are gone. The worktree rule for working roles stays, because it is a team rule, not part of the throughput experiment.

## Next

UI and UX defects found by a real-use test, deferred as not urgent:

- An approval prompt shows only elapsed time, denies automatically after 30 s, and the agent then retries the same destructive command. Decided: show the remaining time, and treat expiry as a hard stop that the model must not retry.
- Single newlines in assistant output collapse into one paragraph. Decided: enable GFM line breaks.
- The Settings dialog does not trap keyboard focus.
- Four statistics buttons have accessible names that omit their visible values.
- An image attachment chip shows only a thumbnail, so several images cannot be told apart.
- The add-workspace dialog loses its empty hint once a path is typed.

## Later

- A jump-to-latest control in long conversations, and opening a reloaded conversation at its newest message.
- Form fields without `id` or `name`, and password fields without `autocomplete`.
- A filter for the built-in plugin list, today one long mixed scroll.
- Make the complexity measurement agree with the repository's own gate, or delete the duplicate.

## Merging

A change merges when its recorded approvals are satisfied and continuous integration is green on the final commit. The director merges. The implementer does not.
