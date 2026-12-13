# Host

Host turns a named Profile into a running Cordis application. It owns Profile selection, the application lifetime, and the instance lock and process controls used by the CLI. Profile entries activate domain services and optional interfaces such as the Web listener.

## Usage

The supported user entry point is the root package's CLI:

```sh
mini-harness web --dump-config
mini-harness web --no-open --port 3838
```

The first command inspects the effective configuration without importing plugins. The second starts the Web Profile in the foreground. Use `--detached` for an independent process, then `mini-harness status` or `mini-harness stop` to inspect or stop it. All commands for an instance must use the same `MINI_HARNESS_HOME`.

[Profiles](../../../docs/profiles.md) owns the named-package layout, YAML syntax, layer precedence and package-management workflow. [Getting started](../../../docs/user/getting-started.md) covers end-user setup. Host has no public `@catyugu/mini-harness/host` SDK export; plugins consume the services declared by their dependencies instead of booting another application.

## Composition and ownership

- [profile.ts](src/profile.ts) selects and initializes named Profile directories and provides CLI inspection. The [Profile Include](../../../vendor/cordis-include/src/index.ts) plugin owns YAML composition and persistence.
- [application.ts](src/application.ts) creates the root Context and supplies runtime paths (`harnessState`) and launcher inputs (`harnessLaunch`, declared in [index.ts](src/index.ts)). The server Loader (`harnessLoader`) owns root Entries and scoped groups. The application returns its Context and an idempotent asynchronous `close()` operation.
- [process.ts](src/process.ts) owns the application-home instance lock and serves `status` and `stop` on a local control endpoint. It authenticates these requests using a private per-launch credential. The process controls work for any Profile. Active plugins may return additional status text through the synchronous Cordis `harness/status` event. Only authenticated status requests query these contributions; the launcher does not read plugin resources. A refused start names the instance that holds the home, its phase and the home itself.

The root CLI owns terminal signals and the local instance lifetime. It parses only launcher options, stopping at the first application argument (or `--`). The selected Profile receives the remaining arguments verbatim as an immutable `harnessLaunch.args` array. Application plugins own their parsing, validation, help and behavior; the launcher never recognizes application options. A custom Profile can compose native plugins without the Web server or plugin-management UI; installing an npm dependency alone does not activate it.

## Lifecycle and failures

Boot mounts the Profile Include and awaits `harness/ready`, `harness/start` and `harness/open` in order. The Loader records activation failures and checks that the Profile's required Entries are active. An inactive required Entry or a startup hook failure closes the partial application and fails the launch.

Shutdown emits `harness/seal`, awaits `harness/quiesce` and `harness/drain`, and closes the Profile tree. Cleanup advances to later stages if an earlier stage fails. An application can call `harnessLaunch.shutdown(exitCode)` to initiate this sequence. An optional completion callback runs after successful disposal and lock release. Interactive invocations also supply the normalized launch command as immutable `harnessLaunch.argv`, without one-time launcher actions. The CLI aborts `harnessLaunch.signal` when shutdown starts so long-running startup hooks can stop promptly.

## Testing

[Profile tests](../../../test/system/profiles.test.ts) cover layer composition, standalone native entries and persistence. [Detached-process tests](../../../test/system/detached.test.ts) cover readiness, locking and port collisions. The authentication and trusted-plugin boundaries are documented in [SECURITY.md](../../../SECURITY.md); the broader startup flow is in [composition](../../../docs/subsystems/composition.md).
