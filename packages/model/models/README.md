# Models

Models publishes the provider-independent directory and Composer selector. It uses the model source/adapter contract from LLM; [Pi provider](../provider-pi/README.md) is a separate optional feature.

## Model contributions

[`@catyugu/mini-harness/llm`](../llm/src/index.ts) exposes `ModelSource` and `ModelCatalogPort`. A source lists discoverable models and resolves a choice together with its capabilities; optional `available()` can wait for asynchronous availability information. [`@catyugu/mini-harness/llm`](../llm/src/index.ts) defines model choices and capability records.

Inject `harnessModels` and register a source with its matching [LLM adapter](../llm/README.md):

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { LlmAdapter } from '@catyugu/mini-harness/llm';
import type { ModelSource } from '@catyugu/mini-harness/llm';

export function registerProvider(ctx: Context, source: ModelSource, adapter: LlmAdapter) {
  ctx.harnessModels.register(source, adapter);
}
```

The model runtime registers each source with its adapter in a single contribution. The nearest scope wins, then higher priority. Equal-ranked matches are unavailable. `harnessModels.registerOverride` supplies transport for matching choices while retaining the winning model definition. A mutable source publishes `models/source-changed` with `catalog` for structural changes or `auth` for authentication changes. The runtime reports structural changes through `models/catalog-changed`. Model preferences revalidate on source updates and completed Profile reconciliation. Authentication changes publish `models/auth-changed` without revalidating the recent choice. The Web-only `model-admin` entry updates the generic browser directory on catalog, authentication, preference and committed Profile changes. Model summaries may supply a provider display name; no provider management state is required.

A source may resolve a dynamic model ID that it does not enumerate. A transport override uses an `accepts` predicate that checks the requested model without calling the aggregate catalog. See [adding a model provider](../../../docs/cookbook/adding-a-model-provider.md) for a complete extension workflow.

## Model selection and preferences

[Model selection](../model-selection/README.md) provides application choice and thinking-level helpers; [LLM](../llm/README.md) provides image-capability helpers. An explicit unknown model is an error. An inherited thinking level is retained only when supported; explicit `null` clears it. New images require an image-capable model, while historical images can be presented as text placeholders.

The `model-selection` entry provides `harnessModelSelection` through `ModelSelectionPolicy` from `@catyugu/mini-harness/model-selection`. Selection prefers explicit options, then the selected branch's model, then the application preference. The policy returns the resolved model binding and thinking level, or a reason why the selection is unavailable. The default Conversation strategy passes explicit `{ models, recent }` values from the actual scope, along with requested options and the branch selection. Policies consume these read-only capabilities instead of an arbitrary Cordis Context; a replacement can capture other dependencies declared by its own plugin. Admission and execution share the same choice semantics.

The optional `harnessModelPreference` tracks the recent application choice. It observes `conversation/input-delivered` and remembers the effective model only for an explicit user selection; inherited choices and programmatic inputs do not overwrite it. The browser reads the current preference, which the plugin persists as its native Config. The catalog publishes source and adapter changes directly. The preference service returns the persisted choice independently of catalog availability. Selection resolves it in the caller's scope, and the model directory presents it only while the choice is visible. Transient catalog changes do not erase a user choice. Observation failures are logged without failing the committed operation. A rejected preference update leaves the previous accepted choice and does not fail an accepted run.

## Verification

[Preference tests](../../../test/system/model-persistence.test.ts) cover scoped runs, restarts and failed writes. See [scoped providers](../../../docs/scoped-providers.md), [configuration](../../../docs/configuration.md) and the [package index](../../../docs/packages.md).

The browser [`miniModels` service](src/browser/models.ts) projects the model directory; admission belongs to the Host. The Models feature owns the ordinary Composer model seat and its root, model, thinking-level and detail panes. Its `conversation.model.label`, `.options` and `.pane` children support inline labels and menu extensions. A new Composer draft without an explicit model follows the visible, configured recent preference, including preference changes while editing. Without a preference it displays **Choose model**; the Host validates submissions. Existing conversations retain their branch selection unless the user chooses another model. The recent preference is not a virtual model. On delivery, the server resolves the model and thinking level in the conversation scope and records the effective selection in the transcript.

The Composer keeps the two-level menu from [DSH ModelSelect](https://github.com/deepseek-ai/deepseek-harness/blob/741a7ae1a55f760398cf93ae3fd9dbd97cb07e90/packages/client/ui-model-selection/src/client/ModelSelect.tsx): Model and Thinking level open their respective panes, with model options grouped by provider. The model pane always offers search, including small catalogs. Search matches each query word as a case-insensitive substring of any configured provider or model name/ID; clearing it restores all provider groups. The search field stays visible while results scroll, and choosing a model closes the menu and returns focus to its trigger. The menu is 320px wide on desktop and constrained by the available viewport on narrow screens.
