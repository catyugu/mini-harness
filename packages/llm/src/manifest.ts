import { Service, type Context, type Plugin } from 'mini-harness/cordis';
import { rankScoped, sameRank, scopeOf, type ScopeKey } from '@mini-harness/plugin-api/scopes';
import {
  ModelStreamError,
  type LlmAdapter,
  type LlmPort,
  type LlmRequest,
  type ModelCatalogPort,
  type ModelSource,
  type ResolvedModel,
} from './api.ts';
import type { ModelChoice, ModelSummary } from './vocabulary.ts';

export const metadata = {
  title: 'Model runtime',
  description: 'Resolve model definitions and stream through their selected adapters',
};

type Contribution = {
  adapter: LlmAdapter;
  priority: number;
  owner: Context;
  scope?: ScopeKey;
} & ({ source: ModelSource } | { accepts(model: Readonly<ModelChoice>): boolean });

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
  provide: ['harnessLlm', 'harnessModels'],
  apply(ctx) {
    const contributions = new Set<Contribution>();
    if (!scopeOf(ctx))
      ctx.inject(['harnessChanges'], (scope) => {
        scope.effect(() => scope.harnessChanges.register('models'));
      });
    const invalidate = () => ctx.get('harnessChanges')?.invalidate('models');
    let dirty: 'catalog' | 'auth' | undefined;
    const flush = () => {
      if (!dirty || ctx.get('harnessProfileConfig')?.stable === false) return;
      const kind = dirty;
      dirty = undefined;
      if (kind === 'catalog')
        void ctx.parallel('models/catalog-changed').catch((error) => ctx.logger.warn(String(error)));
      else invalidate();
    };
    const changed = (kind: 'catalog' | 'auth') => {
      if (dirty !== 'catalog') dirty = kind;
      flush();
    };
    ctx.on('models/catalog-changed', invalidate);
    ctx.on('models/source-changed', changed);
    ctx.on('profile/graph-settled', flush);

    const visible = (caller: Context) =>
      rankScoped(scopeOf(caller), contributions).filter(({ owner }) => !owner.fiber.signal.aborted);
    function match(ordered: Contribution[], model: ModelChoice) {
      let selected: Contribution | undefined;
      let definition: { entry: Contribution; model: ResolvedModel } | undefined;
      for (const entry of ordered) {
        if ('source' in entry) {
          const resolved = entry.source.resolve(model);
          if (!resolved) continue;
          if (definition && sameRank(definition.entry, entry)) return null;
          definition ??= { entry, model: resolved };
        } else if (!entry.accepts(model)) continue;
        if (selected && sameRank(selected, entry)) return null;
        selected ??= entry;
      }
      return selected && { transport: selected, definition };
    }
    function models(ordered: Contribution[], lists = new Map<Contribution, ModelSummary[]>()) {
      const summaries: ModelSummary[] = [];
      const matches = new Map<string, ReturnType<typeof match>>();
      for (const entry of ordered) {
        if (!('source' in entry)) continue;
        for (const model of lists.get(entry) ?? entry.source.list()) {
          const key = JSON.stringify([model.provider, model.id]);
          if (!matches.has(key)) matches.set(key, match(ordered, model));
          if (matches.get(key)?.definition?.entry === entry) {
            summaries.push(model);
            matches.set(key, undefined);
          }
        }
      }
      return summaries;
    }
    function add(entry: Contribution) {
      contributions.add(entry);
      changed('catalog');
      return () => {
        if (contributions.delete(entry)) changed('catalog');
      };
    }
    ctx.provide(
      'harnessModels',
      Service.track<ModelCatalogPort>({
        register(source, adapter, priority = 0) {
          const owner = Service.caller(this);
          return add({ source, adapter, priority, owner, scope: scopeOf(owner) });
        },
        list() {
          return models(visible(Service.caller(this)));
        },
        async available() {
          const caller = Service.caller(this);
          const lists = await Promise.all(
            visible(caller).flatMap((entry) =>
              'source' in entry
                ? [
                    Promise.resolve(entry.source.available?.() ?? entry.source.list()).then(
                      (list) => [entry, list] as const,
                    ),
                  ]
                : [],
            ),
          );
          return models(visible(caller), new Map(lists));
        },
        resolve(choice) {
          const ordered = visible(Service.caller(this));
          if (choice.id !== undefined)
            return match(ordered, { provider: choice.provider, id: choice.id })?.definition?.model;
          for (const entry of ordered) {
            if (!('source' in entry)) continue;
            for (const candidate of entry.source.list()) {
              if (candidate.provider !== choice.provider) continue;
              const winner = match(ordered, candidate)?.definition;
              if (winner?.entry === entry) return winner.model;
            }
          }
        },
      }),
    );
    ctx.provide(
      'harnessLlm',
      Service.track<LlmPort>({
        registerOverride(adapter, priority = 0) {
          const owner = Service.caller(this);
          return add({
            adapter,
            accepts: (model) => adapter.accepts(model),
            priority,
            owner,
            scope: scopeOf(owner),
          });
        },
        async countInputTokens(request) {
          const transport = match(visible(Service.caller(this)), request.model)?.transport;
          if (!transport) return;
          const { adapter, owner } = transport;
          const count = adapter.countInputTokens;
          if (count)
            return owner.fiber.run((signal) => count.call(adapter, { ...request, signal }), request.signal);
        },
        async stream(request, emit) {
          request.signal.throwIfAborted();
          const resolved = match(visible(Service.caller(this)), request.model);
          const model = request.model.provider + '/' + request.model.id;
          if (resolved === null) throw new Error('Multiple model adapters accept ' + model);
          if (!resolved) throw new Error('No model adapter accepts ' + model);
          const { adapter, owner } = resolved.transport;
          await owner.fiber.run(async (signal) => {
            for await (const event of streamAdapter(adapter, { ...request, signal })) {
              signal.throwIfAborted();
              emit(event);
            }
          }, request.signal);
        },
      }),
    );
  },
};

export default plugin;
