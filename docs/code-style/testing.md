# Tests

English | [中文](testing.zh.md)

Test observable contracts and failure modes. Keep the smallest suite that can detect the regression. A refactor should remove superseded assertions and fixtures along with obsolete behavior.

## Ownership

| Location                   | Contract                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `packages/<name>/tests/`   | Behavior owned by one package; relative imports stay within it                             |
| `test/framework/`          | Cordis and framework integration                                                           |
| `test/plugins/`            | Contributions, scopes, lifecycle and composition                                           |
| `test/system/`             | Multiple packages, application, HTTP and restart persistence                               |
| `test/browser/`            | User-visible interaction, rendering and responsive workflows                               |
| `scripts/check-package.ts` | Ordinary and relocated installations, installed consumers and separate `--examples` checks |

Give each invariant one primary owner at the lowest suitable layer. Strengthen or replace an existing case before adding another. Cross-layer tests must cover different observable behavior. Shared focus or layout behavior belongs in one browser test, not every feature. Keep example projects outside the ordinary Node and Playwright suites.

## Assertions and fixtures

Assert results, transitions, errors and meaningful effects against an independent expectation. Do not match implementation source, CSS class names, incidental ordering or private call counts. Import reusable fixtures from `@mini-harness/test-support` in the workspace or `@catyugu/mini-harness/test-support` in installed projects. Keep suite-specific code beside its tests. Type-check substantial fixtures. Keep inline source for small loading wrappers. Diagnose installation, startup, request and cleanup separately. Keep ad hoc benchmarks out of regression suites.

## Time

Review fixed waits rather than grepping for them. Wait for a real event, stream or observable condition with `waitUntil` or `expect.poll`. Bound an operation with `AbortSignal.timeout`. A sleep that merely lets implementation time pass is not synchronization.

- In `node:test` use `t.mock.timers.enable` and `t.mock.timers.tick(ms)` for virtual deadlines. Mock `Date` only when read. If a delay depends on timestamps, start at the current time, observe the waiting event and advance to the reported deadline. Test just before and at the boundary.
- Install `page.clock` before navigation. `fastForward` skips an interval; `runFor` fires timers through it. Never rewind a running application. Browser time does not change the Host clock.
- Keep subprocesses, terminals, networking and filesystem events on real time. Allow application startup a specific readiness window once. Do not widen all assertions or shrink real I/O deadlines to treat a synchronization bug.

Follow [module imports](module-imports.md). `pnpm run check:deps` checks declared dependencies, cycles, public entry points and runtime direction. Review the actual contracts and private boundaries too. Commands: [development](../development.md).
