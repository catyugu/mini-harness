import {
  createElement,
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
  type FunctionComponent,
} from 'react';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { OccurrenceProps, SlotViewProps, ViewScope } from './api.ts';
import {
  ChildSlots,
  resolveScope,
  scopeKey,
  useViewSignal,
  type Composition,
  type FactoryDefinition,
} from './composition.ts';
import { ViewBoundary } from './slot.tsx';

const FactoryOwner = createContext<AbortSignal | undefined>(undefined);

function LocalView({
  View,
  owner,
  scope,
  inherited,
}: {
  View: ComponentType<never>;
  owner: OccurrenceProps;
  scope: ViewScope;
  inherited: Composition;
}) {
  const lifetime = useViewSignal(inherited.signal, owner.signal);
  const composition = useMemo(
    () => (lifetime ? { ...inherited, signal: lifetime, scope } : undefined),
    [inherited, lifetime, scope],
  );
  if (!lifetime || lifetime.aborted) return null;
  return (
    <ChildSlots value={composition}>
      {createElement(View as ComponentType<SlotViewProps>, { ...owner, signal: lifetime, scope })}
    </ChildSlots>
  );
}

function FactoryOccurrence({
  definition,
  locals,
  owner,
  scope,
  parent,
}: {
  definition: FactoryDefinition;
  locals: Readonly<Record<string, ComponentType<never>>>;
  owner: OccurrenceProps;
  scope: ViewScope;
  parent?: AbortSignal;
}) {
  const signal = useViewSignal(definition.signal, parent, owner.signal);
  const components = useMemo(() => {
    const result: Record<string, ComponentType<OccurrenceProps>> = {};
    for (const name of Object.keys(locals))
      if (!(name in definition.slots)) throw new Error('Unknown factory local component: ' + name);
    for (const [name, slot] of Object.entries(definition.slots)) {
      const View = locals[name] ?? slot.component;
      result[name] = function FactoryLocal(owner: OccurrenceProps) {
        const origin = useContext(FactoryOwner);
        const inherited = useContext(ChildSlots);
        if (!signal || signal.aborted) return null;
        if (!inherited || origin !== signal)
          throw new Error('Factory local component rendered outside its occurrence');
        const scope = resolveScope(slot.scope, owner.scope ?? inherited.scope);
        const fallback =
          View === slot.component ? undefined : (
            <LocalView View={slot.component} owner={owner} scope={scope} inherited={inherited} />
          );
        return (
          <ViewBoundary key={scopeKey(scope)} fallback={fallback}>
            <LocalView View={View} owner={owner} scope={scope} inherited={inherited} />
          </ViewBoundary>
        );
      };
    }
    return result;
  }, [definition, locals, signal]);
  const composition = useMemo(() => {
    if (!signal) return;
    return { children: definition.children, signal, scope };
  }, [definition, signal, scope]);
  if (!composition || composition.signal.aborted) return null;
  return (
    <FactoryOwner value={composition.signal}>
      <ChildSlots value={composition}>
        {createElement(definition.View as ComponentType<SlotViewProps & { components: typeof components }>, {
          ...owner,
          signal: composition.signal,
          scope,
          components,
        })}
      </ChildSlots>
    </FactoryOwner>
  );
}

/** A definition is shared; scope, local choices and mounted lifetime belong to each occurrence. */
export function createFactoryView(
  record: Observable<FactoryDefinition | undefined>,
  locals: Readonly<Record<string, ComponentType<never>>>,
): FunctionComponent<OccurrenceProps> {
  return function Factory(owner: OccurrenceProps) {
    const inherited = useContext(ChildSlots);
    const definition = useSyncExternalStore(record.subscribe, record.getSnapshot);
    if (!definition) return null;
    const scope = resolveScope(definition.scope, owner.scope ?? inherited?.scope);
    return (
      <ViewBoundary key={definition.id + ':' + scopeKey(scope)}>
        <FactoryOccurrence
          definition={definition}
          locals={locals}
          owner={owner}
          scope={scope}
          {...(inherited ? { parent: inherited.signal } : {})}
        />
      </ViewBoundary>
    );
  };
}
