# Maintainable implementation

English | [中文](maintainability.zh.md)

Use the narrowest contract that solves a real problem. Before adding a wrapper, cache, mode, fallback or dependency, identify the case the existing design cannot handle. Delete the obsolete implementation and its callers in the same change.

## Structure and dependencies

Use [Cordis](../cordis.md) services, scopes and effects rather than parallel registries or lifecycle managers. Infrastructure must not branch on feature names. Group cohesive logic by responsibility, not arbitrary length or file category. Avoid one-function fragments and a catch-all `utils.ts`. Extract shared semantics, not incidental similarity. Keep module evaluation declarative; initialize during activation, never with module-scope `await`.

## State ownership

One mutable fact has one owner. Others read snapshots or derived values. Commands request changes; queries must not mutate their source. Define defaults, units, normalization and capabilities at the owning boundary. Distinguish a draft, its persisted definition and its accepted value when their meanings differ.

```ts
// Avoid: two independently mutable representations.
type WeakSelection = {
  selectedIds: string[];
  selectedCount: number;
};

// Prefer: store the fact once.
function selectedCount(selectedIds: readonly string[]) {
  return selectedIds.length;
}
```

Task termination, execution phase, connection, input restrictions and viewed-result identity are independent facts. Derive controls from them. Use the [Sessions projection driver](../../packages/session/sessions/README.md) for log traversal and branch reconstruction; each plugin supplies its deterministic reducer, not a second traversal cache. Acquiring an object does not prove it is ready. Await readiness, admission or delivery explicitly.

## Errors and asynchronous work

Recover only known conditions. Preserve the cause and report it once at the responsible boundary. Do not return a successful empty result for cancellation. Await work or bind it to its owner. Reuse cancellation signals. Subscribe to existing events instead of polling, and release the listener.

```ts
// Avoid: failure becomes indistinguishable from a valid empty file.
const text = await readFile(path, 'utf8').catch(() => '');

// Prefer: recover only if absence is legitimate for this operation.
async function readOptional(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}
```

```ts
// Avoid: unowned work that may outlive plugin disposal.
void refresh();

// Prefer: register activation-owned work when it must be drained.
await ctx.fiber.run((signal) => refresh(signal));
```

## Readability and review

Use domain names, units and ordinary branches rather than overloaded flags or clever expressions. Comments explain invariants, lifetime and trade-offs, not individual statements. Fix the owning contract rather than special-casing tests. Follow [test](testing.md) and [import](module-imports.md) boundaries.

A container allocates space; each control owns its DOM and interaction. Use flex, grid and container queries. Derive ARIA and CSS from the same responsive state. Keep feature controls local and use stable identities, not labels. See [UI design](ui-design.md).
