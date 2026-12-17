# Add a tool

English | [中文](adding-a-tool.zh.md)

Start with a copy of the [Greeting service](../../examples/greeting-service/README.md) outside the repository. It already has a TypeScript preset and a `./tool` export. Replace `src/tool.ts` with the module below. This simpler tool needs no greeting service or session group.

## Register the tool

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ToolDefinition } from '@catyugu/mini-harness/tools';

export const inject = ['harnessTools'];

const hello: ToolDefinition<{ name: string }> = {
  name: 'hello',
  access: 'always',
  description: 'Return a greeting for a name.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', minLength: 1 } },
    required: ['name'],
    additionalProperties: false,
  },
  isConcurrencySafe: () => true,
  async execute({ name }, { signal }) {
    signal.throwIfAborted();
    return { state: 'finished', content: [{ type: 'text', text: 'Hello, ' + name }] };
  },
};

export function apply(ctx: Context) {
  ctx.harnessTools.register(hello);
}
```

`ToolDefinition` describes the TypeScript arguments. The executor validates the JSON schema before invoking the tool. If you use TypeBox, `defineTool` infers the argument type. Return native text or image blocks and a terminal state, not a provider response.

## Build, activate and call

Use Node.js 22.19 or newer, the matching CLI, and an unused Profile name. **The initialization command replaces the named Profile directory.** For an unpublished build, replace the first command with `npm install --no-save /path/to/mini-harness.tgz`. Otherwise npm can rewrite `peerDependencies` to a local file path and the Profile may reject the plugin. Inside the copy, run:

```sh
npm install
npm run build
npm pack
mini-harness docs-example --from-default-profile web --dump-config
mini-harness docs-example plugin add ./mini-harness-example-greeting-service-1.0.0.tgz
```

Replace the initial `[]` with this sequence in `~/.mini-harness/profiles/docs-example/cordis.patch.yml`:

```yaml
- insert:
    - id: hello
      name: mini-harness-example-greeting-service/tool
```

Start `mini-harness docs-example`. Configure a tool-capable model and ask it to call `hello` with `{"name":"Ada"}`. Expect `Hello, Ada`. Remove the entry; the next model turn must not offer it. Stop with `mini-harness stop`, then run `mini-harness docs-example plugin remove mini-harness-example-greeting-service`.

## Respect ownership

Use `access: 'always'` only when safe in both permission modes. Mutations require `access: 'normal'`. After asynchronous preparation, call `context.assertAllowed()` before starting a side effect. Pass `context.signal` to cancellable I/O. Removal revokes future calls and requests cancellation; it does not roll back completed operations. Only independent calls may opt into concurrency.

When a tool depends on session services, register a `ToolFactory`. Read them from `caller` in `visible` and `resolve`, not from the registering plugin’s context. See [Tools](../../packages/tools/tools/README.md) for factory resolution and disposal. In `documentation`, open `services/harnessTools` then `modules/tools` for the installed declaration of `ToolPort.register`. Compare the [original scoped tool](../../examples/greeting-service/src/tool.ts) with the replacement above.
