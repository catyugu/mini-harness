import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import type { ModelChoice, ModelSource } from '@mini-harness/llm';
import type { ProviderModelDefinition } from '../index.ts';
import type { CatalogModel, CatalogProvider } from './pi-adapter.ts';
import type { ProviderConfig } from './provider-settings.ts';
import { credentialPrefix, type PiCredentials } from './credentials.ts';

/** One provider owns one catalog generation and one bounded authentication task. */
export class Provider implements ModelSource {
  private authenticated = false;
  get configured() {
    return this.authenticated;
  }
  private readonly lifetime = new AbortController();
  private check: { controller: AbortController; work: Promise<void> } | undefined;
  private readonly unsubscribe: () => void;

  constructor(
    readonly catalog: CatalogProvider,
    readonly config: ProviderConfig,
    credentials: PiCredentials,
    private readonly changed: () => void,
    private readonly report: (error: unknown) => void,
  ) {
    this.unsubscribe = credentials.document.subscribe((key) => {
      if (key === credentialPrefix + catalog.id) this.refresh();
    });
    this.refresh();
  }
  private refresh() {
    if (this.lifetime.signal.aborted) return;
    const previous = this.check;
    previous?.controller.abort();
    this.authenticated = false;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const work = Promise.resolve()
      .then(async () => {
        await previous?.work;
        if (signal.aborted) return;
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        let configured = false;
        try {
          const authenticated = await this.catalog.authStatus(deadline);
          deadline.throwIfAborted();
          configured = authenticated;
        } catch (error) {
          if (!signal.aborted)
            this.report(
              new Error(
                (deadline.aborted
                  ? 'Authentication check timed out for '
                  : 'Could not determine authentication status for ') + this.catalog.id,
                { cause: error },
              ),
            );
        }
        if (!signal.aborted) {
          this.authenticated = configured;
          this.changed();
        }
      })
      .finally(() => {
        if (this.check?.controller === controller) this.check = undefined;
      });
    this.check = { controller, work };
  }
  list() {
    if (this.lifetime.signal.aborted) return [];
    return this.catalog.models.map((model) => ({
      provider: this.catalog.id,
      id: model.id,
      name: model.name,
      providerName: this.catalog.name,
      input: model.input,
      configured: this.configured,
      thinkingLevels: getSupportedThinkingLevels(model),
    }));
  }
  async available() {
    while (!this.lifetime.signal.aborted && this.check) await this.check.work;
    return this.list();
  }
  resolve(choice: ModelChoice) {
    if (this.lifetime.signal.aborted || choice.provider !== this.catalog.id) return;
    const model = this.catalog.models.find(({ id }) => id === choice.id);
    return (
      model && {
        model: { provider: choice.provider, id: model.id },
        capabilities: {
          id: model.id,
          name: model.name,
          input: model.input,
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
          reasoning: model.reasoning,
          thinkingLevels: getSupportedThinkingLevels(model),
        },
      }
    );
  }
  async close() {
    this.unsubscribe();
    this.lifetime.abort();
    await this.check?.work;
  }
}

/** Pure management metadata; reading disabled providers never creates a model source. */
export function providerDetails(catalog: CatalogProvider, config: ProviderConfig, native?: CatalogProvider) {
  const { id, name, canSetKey, baseUrl, api } = catalog;
  return {
    id,
    name,
    canSetKey,
    baseUrl,
    api,
    custom: !native,
    models: structuredClone(
      config.models ?? native?.models.map((model) => ({ ...definition(model), templateId: model.id })) ?? [],
    ),
    defaultBaseUrl: native?.baseUrl ?? '',
    endpointCustomized: Boolean(native && config.baseUrl !== undefined),
    modelsCustomized: Boolean(native && config.models !== undefined),
  };
}

export function definition({
  id,
  name,
  input,
  contextWindow,
  maxTokens,
  reasoning,
  thinkingLevelMap,
  compat,
  cost,
}: CatalogModel): ProviderModelDefinition {
  return {
    id,
    name,
    input: [...input],
    contextWindow,
    maxTokens,
    reasoning,
    ...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
    ...(compat === undefined ? {} : { compat }),
    ...(cost === undefined ? {} : { cost }),
  };
}
