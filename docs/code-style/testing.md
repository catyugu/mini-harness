# Tests

Tests protect observable contracts and meaningful failure modes. Prefer a small suite that would catch a real regression over broad mechanical coverage.

## Ownership

- `packages/<name>/tests/`: the owning package's behavior and invariants. Relative source imports stay inside that package; consume dependencies through their declared interfaces or injected services. Never import another package's implementation or export private code for tests.
- `test/framework/`: Cordis integration and framework behavior.
- `test/plugins/`: plugin activation, contributions, scopes, lifecycle, and composition.
- `test/system/`: behavior involving multiple packages, the application, HTTP, persistence across restarts, or distribution boundaries.
- `test/browser/`: user-observable workflows, rendering, and responsive interaction.

## Test economy

- Give each contract one primary test owner at the lowest layer that can exercise it. Add cross-layer coverage for a distinct observable contract, such as wiring the assembled workflow.
- Prefer strengthening, replacing, or deleting an existing case to adding another. Keep unrelated contracts in separate tests. Remove obsolete tests and assertions in the same change as the refactor.
- Browser tests own rendering and interaction. Test shared layout, focus, and responsive behavior centrally, and use feature tests for distinct user workflows.
- Package validation owns distribution and external consumer contracts. Install the tarball, type-check consumers against the installed SDK, and exercise a real external plugin and the installed runtime.

## Test design

- Assert results, state transitions, errors, and externally significant side effects. Avoid matching source text, class names, incidental ordering, and private call counts.
- Use explicit expected values or independently derived invariants, not the implementation under test as the oracle.
- Reuse the harness and mock provider in `test/support/`. Keep setup local when it serves one scenario. Launch independent state for each test.
- Synchronize on events, observable conditions, or awaited work. Avoid arbitrary sleeps and duplicated teardown. Test cancellation and cleanup when they are part of the contract.
- Implement substantial provider and plugin fixtures in type-checked modules. Use inline source strings only for small activation wrappers or source-loading behavior. Diagnose installation, startup, request handling and teardown separately before changing a timeout.
- Keep performance experiments out of regression tests. Do not preserve ad hoc benchmarks without a maintained measurement purpose.

## Time

A fixed real wait for time to pass inside the code under test is a review finding, not a mechanically checked rule. Whether a wait lets implementation time pass or waits for a real event cannot be decided from source, so reviewers apply this rule and no lint gate enforces it.

A fixed real wait is a sleep or timeout whose purpose is to let the code under test reach a later state, because the test could not observe that state directly. Waiting for observable state is not a fixed wait: `waitUntil`, `expect.poll`, an awaited event or stream, and `AbortSignal.timeout` bound a real operation or synchronize on its result instead of assuming elapsed time.

A time-dependent behavior that virtual time can verify must not be tested with a fixed real wait.

- Node suites use `node:test` mock timers: `t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })`, then `t.mock.timers.tick(ms)` or `setTime()`. Mock `Date` only when the code under test reads `Date`. When the code derives a delay from two `Date.now()` calls, enable `setTimeout` and `Date` together at the current time, observe the waiting state through an event (not by polling), read the deadline the code reported, and tick to that deadline. Verify the boundary itself, for example nothing fires at 59_999 ms and the task fires at 60_000 ms.
- Browser suites use `page.clock`, installed before the first navigation. `fastForward` skips a span and runs the timers that fall at its end; `runFor` fires every timer inside the span; `pauseAt`, `setFixedTime` and `resume` cover the remaining cases. Never rewind a running application's clock to an epoch such as 1970: install at the current time and move forward. `page.clock` changes only the browser; the host process keeps its own clock.

Application startup is a real wait the suite absorbs once. A test that starts an application, a session and a profile may wait for first paint or stream readiness with one explicit longer readiness wait, and one first answer may keep a longer assertion window when it includes that startup. Do not widen a global assertion timeout, because that hides latency regressions and lets negative assertions accept a transient wrong state.

Keep real time where the behavior depends on real execution: subprocesses, shell and PTY output, network transport, and file-system events. Do not fake those clocks and do not shrink their timeouts.

Follow [module imports](module-imports.md) in test code as well as production code. See [Development](../development.md) for verification commands.

## Architectural review in existing checks

`pnpm run check:deps` runs the same architecture suite as the Node CI jobs. It enforces workspace dependency direction/cycles, declared dependencies, Host/Client separation, public exports, plugin activation boundaries, React ownership, module initialization and scoped service access. Unused workspace exports fail unless they also represent an installed SDK contract; tests do not justify a public API.

The same suite reports the static service provider/injection graph, production line count, export count and dependency edges. CI compares changes with the merge commit's first parent; locally set `ARCHITECTURE_BASE` to the intended review base. Counts inform review and do not force artificial function splitting or cosmetic deletion.

Assertion/nullability, detached promises, catch sites, listener registrations and timers are review signals, not automatic violations. Check their actual type boundary, error policy, owning lifetime and disposal quiescence; registration counts do not imply missing ownership. Static capability reports also require semantic review for dynamic/scoped providers. Existing integration tests verify cancellation, branch replay, reconnect, replacement and cleanup; heuristics cannot prove those contracts.
