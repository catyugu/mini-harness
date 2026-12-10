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

A time-dependent behavior that virtual time can verify must not be tested with a fixed real wait.

- Node suites use `node:test` mock timers: `t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })`, then `t.mock.timers.tick(ms)` or `setTime()`. Verify the boundary itself, for example nothing fires at 59_999 ms and the task fires at 60_000 ms.
- Browser suites use `page.clock`, installed before the first navigation. `fastForward` skips a span and runs the timers that fall at its end; `runFor` fires every timer inside the span; `pauseAt`, `setFixedTime` and `resume` cover the remaining cases. `page.clock` changes only the browser: the host process keeps its own clock.

Keep real time where the behavior depends on real execution: subprocesses, shell and PTY output, network transport, and file-system events. Do not fake those clocks and do not shrink their timeouts.

Follow [module imports](module-imports.md) in test code as well as production code. See [Development](../development.md) for verification commands.

## Architectural review in existing checks

`pnpm run check:deps` runs the same architecture suite as the Node CI jobs. It enforces workspace dependency direction/cycles, declared dependencies, Host/Client separation, public exports, plugin activation boundaries, React ownership, module initialization and scoped service access. Unused workspace exports fail unless they also represent an installed SDK contract; tests do not justify a public API.

The same suite reports the static service provider/injection graph, production line count, export count and dependency edges. CI compares changes with the merge commit's first parent; locally set `ARCHITECTURE_BASE` to the intended review base. Counts inform review and do not force artificial function splitting or cosmetic deletion.

Assertion/nullability, detached promises, catch sites, listener registrations and timers are review signals, not automatic violations. Check their actual type boundary, error policy, owning lifetime and disposal quiescence; registration counts do not imply missing ownership. Static capability reports also require semantic review for dynamic/scoped providers. Existing integration tests verify cancellation, branch replay, reconnect, replacement and cleanup; heuristics cannot prove those contracts.
