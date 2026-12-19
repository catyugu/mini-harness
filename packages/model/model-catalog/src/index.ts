import { Service, type Context, type Plugin } from '@mini-harness/cordis';
import { rankScoped, sameRank, scopeOf, type ScopeKey } from '@mini-harness/scopes';
import {
  ModelStreamError,
  validateBoundRequest,
  type LlmAdapter,
  type ModelBinding,
  type LlmRequest,
  type ModelCatalogPort,
  type ModelSource,
  type ResolvedModel,
} from '@mini-harness/llm';
import type { ModelChoice, ModelSummary } from '@mini-harness/llm';

type ContributionInput = {
  priority: number;
  owner: Context;
} & (
  | { source: ModelSource; adapter: LlmAdapter }
  | { adapter: LlmAdapter & { accepts(model: Readonly<ModelChoice>): boolean } }
);

type Contribution = ContributionInput & { scope?: ScopeKey; signal: AbortSignal };

type Listings = ReadonlyMap<Contribution, ModelSummary[]>;

async function* streamAdapter(adapter: LlmAdapter, request: LlmRequest) {
  try {
    yield* adapter.stream(request);
  } catch (error) {
    request.signal.throwIfAborted();
    const kind = adapter.classifyError?.(error);
    throw kind ? new ModelStreamError(error, kind) : error;
  }
}

export default {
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
        if (definition && !sameRank(definition.entry, entry)) break;
        if ('source' in entry) {
          const resolved = entry.source.resolve(model);
          if (!resolved) continue;
          if (definition) return;
          definition = { entry, model: resolved };
        } else if (!entry.adapter.accepts(model)) continue;
        if (selected && sameRank(selected, entry)) return;
        selected ??= entry;
      }
      if (selected && definition) return { transport: selected, definition };
    }
    function bind({ transport, definition }: NonNullable<ReturnType<typeof match>>): ModelBinding {
      const { adapter, owner } = transport;
      const { model, capabilities } = definition.model;
      const lifetime = AbortSignal.any([transport.signal, definition.entry.signal]);
      function requestSignal(request: LlmRequest) {
        validateBoundRequest(definition.model, request);
        const signal = AbortSignal.any([request.signal, lifetime]);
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
    function* models(ordered: Contribution[], provider?: string, lists?: Listings) {
      // Resolve each identity once. A present key with no value has nothing left to publish,
      // whether the match was ambiguous or its winning source already yielded it.
      const matches = new Map<string, ReturnType<typeof match>>();
      for (const entry of ordered) {
        if (!('source' in entry)) continue;
        for (const model of lists?.get(entry) ?? entry.source.list()) {
          if (provider !== undefined && model.provider !== provider) continue;
          const key = JSON.stringify([model.provider, model.id]);
          if (!matches.has(key)) matches.set(key, match(ordered, model));
          const selected = matches.get(key);
          if (selected?.definition.entry !== entry) continue;
          matches.set(key, undefined);
          yield { model, selected };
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
          return add({ source, adapter, priority, owner: Service.caller(this) });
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
          return Array.from(models(visible(caller), undefined, new Map(lists)), ({ model }) => model);
        },
        resolve({ id, provider }) {
          const ordered = visible(Service.caller(this));
          const binding =
            id === undefined
              ? models(ordered, provider).next().value?.selected
              : match(ordered, { provider, id });
          return binding && bind(binding);
        },
        registerOverride(adapter, priority = 0) {
          return add({ adapter, priority, owner: Service.caller(this) });
        },
      }),
    );
  },
} satisfies Plugin.Object;
