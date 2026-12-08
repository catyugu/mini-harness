# TypeScript nullability and invariants

**Nullability must represent a legitimate domain state. The producer owns the invariant; consumers should be able to rely on it.**

| Rule                                            | Avoid                                                      | Prefer                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| Required internal data is non-null.             | `service?: Service` for a required dependency              | `service: Service`, guaranteed by injection                                |
| Resolve external uncertainty once.              | Defaults or validation repeated in consumers               | Validate `unknown` and resolve effective config at entry                   |
| Use absence only when meaningful.               | `T \| undefined` for incomplete initialization or a defect | Complete construction or explicit lifecycle stages                         |
| Encode state-dependent fields together.         | `running: boolean; run?: Run`                              | A discriminated union of idle and running states                           |
| Distinguish lookup from required access.        | Repeated nullable lookups by ID                            | `find(id)` for optional lookup; required value or explicit error otherwise |
| Keep optional capability checks at composition. | `ctx.get('requiredService')?.execute()`                    | Required `inject` and direct service access                                |
| Do not conceal broken invariants.               | `runtime?.execute()`; `value ?? {}`                        | A non-null contract or one explicit invariant check                        |
| Do not confuse falsy values with absence.       | `timeout \|\| defaultTimeout`                              | `timeout ?? defaultTimeout` when omission is legal                         |
| Do not fabricate a stronger type.               | `value!`, `value as T`, or double assertions without proof | Narrow the type or fix the producer                                        |

## Effective configuration

```ts
type Config = { timeoutMs: number };

// Avoid: every consumer resolves its own defaults.
function executeWithDefaults(input: Partial<Config>) {
  return run(input.timeoutMs ?? 30000);
}

// Prefer: resolve validated input once, at configuration assembly.
function resolveConfig(input: Partial<Config>): Config {
  return { timeoutMs: input.timeoutMs ?? 30000 };
}

function execute(config: Config) {
  return run(config.timeoutMs);
}
```

## State and resource contracts

```ts
// Avoid: illegal field combinations are representable.
type WeakSession = {
  status: 'idle' | 'running';
  run?: Run;
  controller?: AbortController;
};

// Prefer: the state establishes the available data.
type Session = { status: 'idle' } | { status: 'running'; run: Run; controller: AbortController };

function stop(session: Session) {
  if (session.status === 'running') session.controller.abort();
}
```

```ts
// Avoid: repeated lookup of an already acquired resource.
declare function executeById(id: string): void;

// Prefer: acquire once at the owning boundary.
declare function findSession(id: string): Session | undefined;
declare function requireSession(id: string): Session;
declare function executeSession(session: Session): void;
```

These names illustrate distinct contracts; do not add both lookup methods without a consumer. Pass acquired resources directly while their lifetime is guaranteed.

## Property contracts

| Data category                                                | Representation          |
| ------------------------------------------------------------ | ----------------------- |
| Incremental updates, configuration overrides and inheritance | `field?: T`             |
| Fixed-shape runtime state with a legitimately absent value   | `field: T \| undefined` |
| Explicit empty value that must survive serialization         | `field: T \| null`      |
| Resolved and validated required data                         | `field: T`              |

Property omission means that no value is supplied. In an override, it preserves the inherited value. A present property containing `undefined` is not equivalent to an omitted property during object merging. JSON serialization discards undefined-valued properties; use null for explicit serialized emptiness.

Never combine absence representations: `T | null | undefined`, `field?: T | undefined`, and `field?: T | null` are forbidden, including equivalent aliases and mapped types. If omission and an explicit reset are both meaningful, represent reset as a named domain operation or value, not a second absence marker.

## Function parameters

Use `param?: T` when a caller may omit a parameter, or a default parameter when the function owns its default. Omit optional arguments rather than passing `undefined` explicitly. Use `param: T | null` when an explicit empty value or reset is part of the call contract. Never declare a parameter as `T | undefined` or pass `undefined` as an argument. An optional nullable parameter (`param?: T | null`) is allowed if and only if omission and `null` have distinct domain semantics. Otherwise, use a single absence representation. Prefer explicit arguments when omission adds no necessary behavior. TypeScript permits explicit `undefined` at optional parameters; this is a source-level convention, not a reason to add runtime checks. The rule concerns parameters, not fixed-shape internal state or lookup return values.

```ts
// Avoid: the caller must pass an unnecessary placeholder.
declare function findByName(name: string, scope: Scope | undefined): Item | undefined;

// Prefer: the scope argument can actually be omitted.
declare function findByName(name: string, scope?: Scope): Item | undefined;
declare function selectScope(scope: Scope | null): void;
findByName('item');
selectScope(null);

// Valid: omission retains the setting; null explicitly disables the timeout.
declare function updateTimeout(timeoutMs?: number | null): void;
updateTimeout();
updateTimeout(null);
updateTimeout(30000);
```

Do not use overloads, argument-count dispatch, or sentinel values in unconstrained types merely to bypass optionality rules. Prefer a single explicit contract; distinguish operations by domain semantics rather than argument presence.

Separate drafts and overrides from resolved data. Resolve defaults, inheritance and external uncertainty at the owning boundary. Do not reuse a weak input contract for validated runtime state or mechanically replace optional properties with required undefined-valued properties.

Use empty collections for empty collections, `unknown` for unvalidated input, and the established error contract for failures.

Do not use `undefined` interchangeably for cancellation, failed execution, missing resources, and unfinished initialization. Do not add a general result wrapper unless callers need to branch on failure types.

## Compiler checks

Keep `strict` enabled. The recommended target also includes `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`; actual options live in [tsconfig.json](../../tsconfig.json). Address diagnostics with better contracts, narrowing, iteration, or tuples rather than scattered fallbacks and assertions.

Do not use optional chaining, nullish defaults or repeated presence checks on values whose established internal contract is non-null. Validate external input at its boundary; do not repeat that validation in trusted consumers.
