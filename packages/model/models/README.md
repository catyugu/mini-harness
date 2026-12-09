# Models

Models owns model discovery, the default provider and credential store, and the recent application model. It supplies independently replaceable capabilities so an external provider can own its own configuration without depending on the Pi store.

## Model contributions

[`mini-harness/models`](src/server/api.ts) exposes `ModelSource`, `ModelCatalogPort` and `ModelPreference`. A source lists discoverable models and resolves a choice together with its capabilities; optional `available()` can wait for asynchronous availability information. [`mini-harness/models/catalog`](src/shared/catalog.ts) defines catalog and capability records.

Inject `harnessModels` and register a source with its matching [LLM adapter](../llm/README.md):

```ts
import type { Context } from 'mini-harness/cordis';
import type { LlmAdapter } from 'mini-harness/llm';
import type { ModelSource } from 'mini-harness/models';

export function registerProvider(ctx: Context, source: ModelSource, adapter: LlmAdapter) {
  ctx.harnessModels.register(source, adapter);
}
```

The model runtime registers each source with its adapter in a single contribution. The nearest scope wins, then higher priority. Equal-ranked matches are unavailable. `harnessModels.registerOverride` supplies transport for matching choices while retaining the winning model definition. A mutable source publishes `models/source-changed` with `catalog` for structural changes or `auth` for authentication changes. The runtime reports structural changes through `models/catalog-changed`. Model preferences revalidate on source updates and completed Profile reconciliation. Authentication changes publish `models/auth-changed` without revalidating the recent choice. The Web-only `model-admin` entry updates the browser projection when the catalog, authentication state, or recent model changes.

A source may resolve a dynamic model ID that it does not enumerate. A transport override uses an `accepts` predicate that checks the requested model without calling the aggregate catalog. See [adding a model provider](../../../docs/cookbook/adding-a-model-provider.md) for a complete extension workflow.

## Built-in composition and storage

The [base Profile](../../../profiles/base.patch.yml) mounts the model runtime, provider store, Pi adapter and recent-model preference as separate entries. The runtime provides both model discovery and transport; the Pi adapter registers a single contribution from the store. The `model-admin` Web adapter provides the browser model catalog and contributes model controls and settings when their UI services are available.

The application Profile owns declarative provider configuration in the `model-store` Entry Config. The [store](src/server/store.ts) projects it into a live catalog. Use `apiKeyEnv` for a credential reference, not a literal key. Its `providers` object holds custom definitions and their catalogs; its optional `builtins` object holds endpoint and catalog overrides by built-in Provider ID. An omitted built-in `models` field inherits the adapter's catalog. An explicit empty array hides all of that provider's models. The store resolves persisted configuration and native definitions into the effective catalog at commit time. An edited built-in model stores its native `templateId` explicitly, independent of previous overrides and model renames. Every saved model definition contains its complete editable metadata; HTTP edits and file loading validate the same fields. Independent models use the provider connection. Optional `thinkingLevelMap`, `compat`, and `cost` use the Pi SDK's typed schemas; compatibility fields are validated against the effective API. The editor preserves these settings. When changing a custom provider's protocol, saving requires confirmation if the draft contains model `compat` or `thinkingLevelMap`. Confirming clears these two fields; cost and editable metadata remain intact. Connection fields (`api`, `baseUrl`, `headers`) remain provider-owned. Native template metadata remains adapter-owned; a missing native template makes its derived model unavailable. Built-in models continue to use their native Pi adapter and authentication.

**Settings → Model** uses the same editor to add and edit a provider. Custom providers have a fixed ID, an editable display name, an endpoint, a protocol and a catalog. The editor accepts an empty catalog, manual model entries, drag-and-drop reordering and explicit model capabilities. **Restore default models** replaces a built-in editor's draft with the adapter's current default catalog. Save applies it. The built-in store resolves only model IDs in the effective catalog.

**Fetch available models** works from the draft when the server-advertised protocol supports discovery. The default adapter defines and validates supported protocols, labels, loaders and discovery together. Provider administration and protocol choices are exposed only while the Pi adapter is active. The server queries the configured endpoint; discovery makes no configuration changes. The draft API key takes precedence; a blank key reuses the provider's saved API key, including when testing a different endpoint or protocol. Other credential sources are used only for the saved connection. The server deduplicates Model IDs. The picker starts with the currently configured IDs selected (all when no ID has been entered). Applying the selection adds newly selected models, removes deselected listed models, and keeps manual models outside the listing and existing settings for retained models. An empty selection may produce an empty catalog. Listing metadata supplies capabilities where available, otherwise the shared defaults apply.

Saved keys belong to the DSH-style `.credentials.yaml` credential document (`version: 1`, `refs`, and `records`, with Pi credentials under `llm-pi-ai/<provider-id>`) and are never returned to the editor. A blank key field keeps the saved credential. Removing a built-in provider clears its saved settings and credential, returning it to its adapter defaults. Removing a custom provider deletes its definition and credential. Provider configuration edits use the Profile transaction, and credential writes use the credential document's write sequence. Online edits retain unchanged `!!js` source expressions, including expressions inside reordered model definitions. A changed scalar expression is replaced by the explicitly edited value; changing part of an expression that produces an entire object or array requires editing the expression in the local YAML file. They are separate commits: if a credential write fails after a successful config edit, the config edit remains accepted. The effective catalog is published without waiting for authentication. Local custom credentials are resolved synchronously. `list()` returns a snapshot; `available()` joins existing native authentication checks without starting new ones. Only configuration changes, native provider registration initiate checks. External file edits require reload or restart. Provider edits never wait for those checks. Replaced and removed checks are aborted, successors wait for their predecessors, and adapter/store disposal drains owned checks. Authentication results publish independently of catalog structure. Native authentication checks have a five-second per-provider deadline and must settle on abort. A failed or timed-out check is reported and leaves only that provider unconfigured until a provider change, without hiding its saved credential.

`harnessModelStore` is an internal capability of the default provider implementation, not an installed SDK export. Third-party providers use the public source/adapter contract and their own persistence.

## Model selection and preferences

[`mini-harness/models/selection`](src/server/selection.ts) provides model, thinking-level and image-capability selection helpers. An explicit unknown model is an error. An inherited thinking level is retained only when supported; explicit `null` clears it. New images require an image-capable model, while historical images can be presented as text placeholders.

The `model-selection` entry provides `harnessModelSelection` through `ModelSelectionPolicy` from `mini-harness/models`. Selection prefers explicit options, then the selected branch's model, then the application preference. The policy returns the resolved model binding and thinking level, or a reason why the selection is unavailable. Conversation Execution consumes this policy rather than owning it.

The optional `harnessModelPreference` tracks the recent application choice. It observes `runs/input-accepted` and remembers the effective model only for an explicit user selection; inherited choices and programmatic inputs do not overwrite it. The browser reads the current preference, which the plugin persists as its native Config. The catalog publishes source and adapter changes directly. The preference is available only while its selected model resolves in the application catalog; transient catalog changes do not erase a user choice. Observation failures are logged without failing the committed operation. A rejected preference update leaves the previous accepted choice and does not fail an accepted run.

## Verification

[Adapter tests](tests/adapter.test.ts) cover native protocol conversion, credentials, refresh failures and cancellation. [Preference tests](../../../test/system/model-persistence.test.ts) cover scoped runs, restarts and failed writes. See [scoped providers](../../../docs/scoped-providers.md), [configuration](../../../docs/configuration.md) and the [package index](../../../docs/packages.md).

The browser [`miniModels` service](src/browser/api.ts) owns the model catalog and validates Composer submissions. The [Model Picker](src/browser/model-picker-view.tsx) is a reusable view for Composer, Context settings and Subagents. Callers render the component with the catalog, current choice and selection handler. The picker previews the draft selection from the browser catalog. On delivery, the server resolves the model and thinking level in the conversation scope and records the effective selection in the transcript.
