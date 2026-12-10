---
name: mini-harness-real-use-test
description: Use when testing a mini-harness build or candidate as a real user in an isolated environment, especially for first-run onboarding, workspace registration, a real model conversation, file editing, and UI evidence. Complements the mini-harness-team skill.
---

# Real-use test in isolation

Run the built application the way a user would, without touching the user's normal application home. This procedure is verified against `main` after the default-workspace change and should be updated when the launch or onboarding flow changes.

## Preconditions

- The repository dependencies are installed and `pnpm run build` passes.
- A browser page can be opened by the agent, separate from the user's tabs.
- A model provider is available. Prefer configuring it through Settings; copying an existing `.credentials.yaml` into the isolated home is acceptable for a read-only test, but never print, screenshot, or commit it.

## Procedure

1. Build and record the exit code:

   ```sh
   pnpm run build
   ```

2. Create an application home outside the repository, for example under the OS temp directory, and select a free high port. Set `MINI_HARNESS_HOME` for the process only.
3. Launch without opening a browser:

   ```sh
   MINI_HARNESS_HOME=<temporary-home> node dist/bin/mini-harness.js --no-open --port <free-port>
   ```

   Record the printed URL. Open it in a new page that you created.

4. Confirm `<application home>/default-workspace` exists and is registered as the first workspace. Optionally register one temporary project directory. Do not use the repository or the user's files.
5. Select a provider and model. If the provider came from copied credentials, say so; the UI configuration path remains unverified.
6. Run one realistic task that changes a file, for example create a file, edit it, then read it back. Verify the result on disk and in the conversation.
7. Inspect the browser console and failed network requests. Capture screenshots from the actual run for UI behavior.
8. Reload the page and confirm the conversation, selection, and open panels survive.
9. Stop the server, remove the temporary home and scratch project, and close the page.

## Known behavior

- When no workspace is registered, mini-harness creates and registers `<application home>/default-workspace`. Later starts keep the saved catalog, and `defaultId` is the first saved workspace. `--cwd` is only the working directory for conversations without a workspace; it does not register a workspace. Source: `packages/workspaces/README.md` and `packages/workspaces/src/server/catalog.ts`.
- A new conversation needs a model selection once; the first accepted message records the preference.
- The conversation title is generated after the run; tool records are collapsed by default.

## Evidence

Keep evidence outside the repository. Report the commands and exit codes, the commit, the provider source, the exact reproduction, expected and actual behavior, screenshots, and the scenarios that remain unverified. Do not claim a check passed unless it was run.
