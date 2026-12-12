import { Service, type Context, type Plugin } from '@catyugu/mini-harness/cordis';
import { rankScoped, sameRank, scopeOf, type ScopeKey } from '@mini-harness/plugin-api/scopes';
import {
  ModelStreamError,
  type LlmAdapter,
  type ModelBinding,
  type LlmRequest,
  type ModelCatalogPort,
  type ModelSource,
  type ResolvedModel,
} from './api.ts';
import type { ModelChoice, ModelSummary } from './shared/vocabulary.ts';

type ContributionInput = {
  priority: number;
  owner: Context;
} & (
  | { source: ModelSource; adapter: LlmAdapter }
  | { adapter: LlmAdapter & { accepts(model: Readonly<ModelChoice>): boolean } }
);

type Contribution = ContributionInput & { scope?: ScopeKey; signal: AbortSignal };

async function* streamAdapter(adapter: LlmAdapter, request: LlmRequest) {
  try {
    yield* adapter.stream(request);
  } catch (error) {
    request.signal.throwIfAborted();
    const kind = adapter.classifyError?.(error);
    throw kind ? new ModelStreamError(error, kind) : error;
  }
}

const plugin: Plugin.Object = {
  provide: ['harnessModels'],
  apply(ctx) {
    const contributions = new Set<Contribution>();
    const changed = (kind: 'catalog' | 'auth') => {
      const event = kind === 'catalog' ? 'models/catalog-changed' : 'models/auth-changed';
      void ctx.parallel(event).catch((error) => ctx.logger.warn(String(error)));
    };
    ctx.on('models/source-changed', changed);

    const visible = (caller: Context) =>
      rankScoped(scopeOf(caller), contributions).filter(({ signal }) => !signal.aborted);
    function match(ordered: Contribution[], model: ModelChoice) {
      let selected: Contribution | undefined;
      let definition: { entry: Contribution; model: ResolvedModel } | undefined;
      for (const entry of ordered) {
        if ('source' in entry) {
          const resolved = entry.source.resolve(model);
          if (!resolved) continue;
          if (definition && sameRank(definition.entry, entry)) return;
          definition ??= { entry, model: resolved };
        } else if (!entry.adapter.accepts(model)) continue;
        if (selected && sameRank(selected, entry)) return;
        selected ??= entry;
      }
      if (selected && definition) return { transport: selected, definition };
    }
    function bind({ transport, definition }: NonNullable<ReturnType<typeof match>>): ModelBinding {
      const { adapter, owner } = transport;
      const { model, capabilities } = definition.model;
      const signals = [transport.signal, definition.entry.signal];
      function requestSignal(request: LlmRequest) {
        if (request.model.provider !== model.provider || request.model.id !== model.id)
          throw new Error('Request does not match its selected model');
        const signal = AbortSignal.any([request.signal, ...signals]);
        signal.throwIfAborted();
        return signal;
      }
      return {
        model,
        capabilities,
        async countInputTokens(request) {
          const signal = requestSignal(request);
          const count = adapter.countInputTokens;
          if (count) return owner.fiber.run((signal) => count.call(adapter, { ...request, signal }), signal);
        },
        async stream(request, emit) {
          const lifetime = AbortSignal.any(signals);
          const signal = requestSignal(request);
          await owner.fiber.run(async () => {
            for await (const event of streamAdapter(adapter, { ...request, signal })) {
              lifetime.throwIfAborted();
              // Caller cancellation may finish with a native aborted message; withdrawn bindings cannot emit.
              if (event.type !== 'done' || event.message.stopReason !== 'aborted') signal.throwIfAborted();
              emit(event);
            }
          }, lifetime);
        },
      };
    }
    function* models(ordered: Contribution[], lists = new Map<Contribution, ModelSummary[]>()) {
      const matches = new Map<string, ReturnType<typeof match>>();
      for (const entry of ordered) {
        if (!('source' in entry)) continue;
        for (const model of lists.get(entry) ?? entry.source.list()) {
          const key = JSON.stringify([model.provider, model.id]);
          if (!matches.has(key)) matches.set(key, match(ordered, model));
          const selected = matches.get(key);
          if (selected?.definition.entry === entry) {
            yield { model, selected };
            matches.set(key, undefined);
          }
        }
      }
    }
    function add(input: ContributionInput) {
      return input.owner.effect(() => {
        const lifetime = new AbortController();
        const scope = scopeOf(input.owner);
        const entry = {
          ...input,
          ...(scope === undefined ? {} : { scope }),
          signal: AbortSignal.any([lifetime.signal, input.owner.fiber.signal]),
        };
        contributions.add(entry);
        changed('catalog');
        return () => {
          contributions.delete(entry);
          lifetime.abort(new Error('Selected model contribution was removed'));
          changed('catalog');
        };
      });
    }
    ctx.provide(
      'harnessModels',
      Service.track<ModelCatalogPort>({
        register(source, adapter, priority = 0) {
          const owner = Service.caller(this);
          return add({ source, adapter, priority, owner });
        },
        list() {
          return Array.from(models(visible(Service.caller(this))), ({ model }) => model);
        },
        async available() {
          const caller = Service.caller(this);
          const lists = await Promise.all(
            visible(caller)
              .filter((entry) => 'source' in entry)
              .map(async (entry) => {
                try {
                  const list = await entry.owner.fiber.run(
                    () => entry.source.available?.() ?? entry.source.list(),
                    entry.signal,
                  );
                  return [entry, list] as const;
                } catch (error) {
                  if (!entry.signal.aborted) throw error;
                  return [entry, [] as ModelSummary[]] as const;
                }
              }),
          );
          return Array.from(models(visible(caller), new Map(lists)), ({ model }) => model);
        },
        resolve(choice) {
          const ordered = visible(Service.caller(this));
          if (choice.id !== undefined) {
            const selected = match(ordered, { provider: choice.provider, id: choice.id });
            return selected && bind(selected);
          }
          for (const { model, selected } of models(ordered))
            if (model.provider === choice.provider) return bind(selected);
        },
        registerOverride(adapter, priority = 0) {
          const owner = Service.caller(this);
          return add({ adapter, priority, owner });
        },
      }),
    );
  },
};

export default plugin;
