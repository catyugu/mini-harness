# Cordis

Node.js and the browser use the same Cordis implementation. The private
workspace packages are built into the single `mini-harness` npm package.

| Workspace package | Source | Responsibility |
| --- | --- | --- |
| `@mini-harness/cosmokit` | [cosmokit](../cosmokit/) | Shared utility types and functions |
| `@mini-harness/cordis` | [cordis](./) | Context, services, injection, events and fibers |
| `@mini-harness/cordis-loader` | [cordis-loader](../cordis-loader/) | Entry identity, reconciliation and scope groups |
| `@mini-harness/cordis-include` | [cordis-include](../cordis-include/) | YAML layering and Profile persistence |

Core and Loader each have their own public module export. The Loader depends on core. Core reads the fiber's entry metadata through a
core-owned type. The Node-only Include owns YAML layering and Profile persistence.

## Origin

Core and Loader were originally derived from DeepSeek Harness commit
[`4b399c39a6d1479cd84ca591b4d7c88e24d38a96`](https://github.com/deepseek-ai/deepseek-harness/tree/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/vendor).
DSH based its core on Cordis 4.0.0-rc.12 and its Loader on 1.0.0-rc.9,
both from Cordis commit `01b396240ce47cf2779c40af9bc445bb748fe112`.
The Cosmokit package uses a subset of DSH's vendored Cosmokit 1.10.0 from
[`07e65ec072aeebe77758fac83a9b6c87c1b8bbcb`](https://github.com/deepseek-ai/deepseek-harness/tree/07e65ec072aeebe77758fac83a9b6c87c1b8bbcb/vendor/cosmokit).
It retains the runtime utilities, object filtering/mapping, array membership/removal and deep equality. The Volatile comparison branch is omitted; Binary, Time, clone and unconsumed exports are not included. The existing logger name conversion is unchanged. Loader `sameData` retains its distinct own-key and `Object.is` semantics.

The following blocks were synced from DeepSeek Harness `master` at
[`da0d9842537f4ce472691d53ad9467eaa5a0b0a8`](https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/vendor):

- Core: lazy service access errors from `vendor/cordis/src/reflect.ts` and
  listener removal guards from `vendor/cordis/src/events.ts`.
- Loader: import task ownership from `vendor/loader/src/config/entry.ts`,
  task settlement from `vendor/loader/src/config/tree.ts`, and ESM/CommonJS
  export normalization from `vendor/loader/src/index.ts`.

The [core license](LICENSE) and [loader license](../cordis-loader/LICENSE)
retain the Shigma and DeepSeek MIT notices.

## Local changes

- Retain the DSH asynchronous lifecycle and effect cleanup, raw and effective
  configuration, context tracing, service isolation, and typed events.
- Bind an abort signal and tracked asynchronous calls to each fiber activation.
- Use a small in-memory Entry Tree with module resolution supplied by each
  host. Include supplies parsed configuration and owns persistence.
- Child composition mounts after its owning Fiber becomes active and is released with that activation.
- Treat config key order as immaterial, replace entries when injection
  requirements change, and report setup failures to the caller.
- Expose unmet required injection names from the fiber's last service check
  for Inspect, without re-evaluating provider checks.
- Use one listener selection path for priority and scope filtering. Cancel
  dispatch to a listener whose owning activation or registration has ended.
- Exclude YAML expressions, HMR, module interop hooks, and volatile schemas.
- Type-check with the application's strict settings and include only the
  Cosmokit utilities the runtime uses.

When syncing, review upstream lifecycle changes alongside their tests, keep
the two runtime targets on the same source, and update the origin above.
