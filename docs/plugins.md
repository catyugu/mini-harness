# Plugin composition and packaging

English | [中文](plugins.zh.md)

A plugin is a trusted Cordis module. Publish compiled ESM through the npm package's `exports`. The Profile Entry's `name` selects a package, an exported subpath or a compiled file. Export a default plugin or named `apply`, `inject` and `provide`. Declare the tested version of `@catyugu/mini-harness` as a peer; alpha contracts can change. Check [security](../SECURITY.md) before enabling code.

Start with [Create a plugin](cookbook/creating-a-plugin.md). Use the [Greeting service](../examples/greeting-service/README.md) for a Host-only module, [Task Notes](../examples/task-notes/README.md) for both runtimes, or [Workbench](../examples/workbench/README.md) for browser contributions. A YAML bundle is an exported resource selected in [Profiles](profiles.md), not another plugin API.

## Browser entries

Use `./host` for Host activation and `./frontend/browser` for browser activation. Export a shared root contract only for actual consumers. Use the `browser` condition for browser-only ESM, for example `"./frontend/browser": { "browser": "./dist/browser/browser.js" }`. A Host plugin can attach a companion relative to its own module:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', 'example-package/frontend/browser');
}
```

An independent browser plugin needs no Host wrapper. Select it directly in the patch:

```yaml
- insert:
    - id: workbench
      name: example-package/frontend/browser
      runtime: browser
```

## Build and share modules

Run `tsc` and `vite build` from the package directory. The [Task Notes preset](../examples/task-notes/vite.config.mjs) uses:

```ts
import { browserLibrary } from '@catyugu/mini-harness/build';

export default browserLibrary({ browser: './src/web.tsx' });
```

TypeScript emits JavaScript and declarations into `dist/`. Vite clears only `dist/browser/`, preserves public filenames and emits private chunks, assets and `manifest.json`. The manifest is not an activation address. Import CSS and assets normally. The preset externalizes exact `peerDependencies` and their subpaths and bundles private dependencies. Use `jsx: "react-jsx"` and a compatible `react` peer; only the renderer creates the React root.

For an independently shared library, export its browser module, declare a peer and list its public specifier in Web App's `libraries`. A missing selected library fails startup. Changing the import map requires a Profile restart and a new page. Ordinary plugin toggles do not. Component styles follow their owning activation.

## Configuration and views

The Host owns `Config` validation. Mark public and editable properties separately; private fields stay on the Host. Browser setup uses `clientConfig` or `miniConfig.resolve(entryId)`, not a configuration copy in `apply`. [Settings](../packages/settings/README.md) explains versioned writes. Register views through `miniSlots.register` inside `miniSlots.inject` for another plugin's declaration. See [UI Slots](../packages/client/ui-slots/README.md).

## Remote services

Define the complete wire contract in a browser-safe module. Matching the service name alone is insufficient; operation names, methods, paths and schemas must agree. The following snippets are the shared contract, Host provider and independent browser consumer:

```ts
// shared.ts (ordinary browser-safe module)
import { defineRemoteService, endpoint, type Remote } from '@catyugu/mini-harness/transport/shared';
import { Type } from 'typebox';

export const status = defineRemoteService('remote.example-package/status', {
  read: endpoint({
    method: 'GET',
    path: '/api/extensions/example/status',
    input: Type.Object({}),
    output: Type.Object({ ready: Type.Boolean() }),
  }),
});

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.example-package/status': Remote.Client<typeof status>;
  }
}
```

```ts
// Host plugin
import type { Context } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@catyugu/mini-harness/transport';
import { status } from './shared.js';

export const inject = ['harnessRoutes'];
export function apply(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  routes.expose(status, { read: () => ({ ready: true }) });
}
```

```ts
// Independent Client plugin
import type { Context } from '@catyugu/mini-harness/cordis';
import { status } from 'example-package/shared';

export const inject = { 'remote.example-package/status': status };
export async function apply(ctx: Context) {
  const result = await ctx['remote.example-package/status'].read({});
  // Consume result in the owning feature.
}
```

Exposure is atomic. The authenticated bootstrap projects the live service. Cordis withdraws dependent Fibers when it disappears. Typed calls follow caller and provider cancellation; a stale handle cannot reach a replacement. The provider token is not authorization. A contract-only module may be bundled without shared runtime identity. Compare the [shared example](../examples/greeting-service/src/remote.ts) and [route](../examples/greeting-service/src/route.ts).

## Catalog resources

Export `./locale/en.json` and `./locale/zh.json` as in the [Task Notes manifest](../examples/task-notes/package.json). Key `meta` by public module specifier. The catalog looks from the Entry subpath up to the package root without activating the plugin. Supply both titles and descriptions. An optional `./icon` or namespaced icon must resolve inside the package to SVG, PNG, JPEG or WebP of at most 256 KiB. Verify light and dark backgrounds.
