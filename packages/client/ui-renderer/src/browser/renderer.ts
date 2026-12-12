import { createElement, type ComponentType } from 'react';
import { Service, type Context } from '@catyugu/mini-harness/cordis';
import type {
  InjectFace,
  FactoryComponentPropsOf,
  FactoryName,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
  PropsRenderSlots,
  SlotDeclarations,
  SlotComponentPropsOf,
  SlotMap,
  SlotMetadata,
  SlotName,
  SlotOptions,
  SlotOutlet,
  RegistrationProps,
  PropsStore,
  Store,
  StoreDefinition,
  ScopeOf,
  PropsScope,
  LocalProps,
  LocalScope,
} from '@mini-harness/ui-slots/browser/api';
import { entryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { SlotCore } from '@mini-harness/ui-slots/browser/core';
import { Slot } from './slot.tsx';

/** Renderer service attaches plugin lifetimes and binds observables to React. */
export class SlotRegistry {
  private readonly core: SlotCore;
  private locale?: LocaleFace;

  constructor(ctx: Context) {
    this.core = new SlotCore(ctx.fiber.signal, (error) => ctx.logger.error(error));
  }

  renderRoot() {
    return createElement(Slot<SlotComponentPropsOf<'app.root'>>, {
      core: this.core,
      outlet: this.outlet('app.root'),
      ...(this.locale ? { locale: this.locale } : {}),
    });
  }

  installLocale(locale: LocaleFace) {
    Service.caller(this).effect(() => {
      if (this.locale) throw new Error('Locale renderer is already installed');
      this.locale = locale;
      return () => {
        delete this.locale;
      };
    });
  }

  declare<N extends SlotName>(
    name: N,
    kind: SlotMap[N]['kind'],
    scope: ScopeOf<N>,
  ): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>> {
    Service.caller(this).effect(() => this.core.declare(name, kind, scope));
    return this.outlet(name);
  }

  outlet<N extends SlotName>(name: N): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>> {
    return this.core.outlet(name);
  }

  inject<N extends SlotName>(name: N, callback: () => (() => void) | Iterable<() => void>) {
    const caller = Service.caller(this);
    return caller.effect(() => {
      let active: (() => unknown) | undefined;
      let declaration: object | undefined;
      let stopped = false;
      const reconcile = () => {
        if (stopped) return;
        const next = this.core.specification(name);
        if (next === declaration) return;
        const previous = active;
        active = undefined;
        declaration = next;
        previous?.();
        if (next) {
          try {
            active = caller.effect(callback);
          } catch (error) {
            stopped = true;
            unsubscribe();
            throw error;
          }
        }
      };
      const unsubscribe = this.core.outlet(name).subscribe(reconcile);
      try {
        reconcile();
      } catch (error) {
        unsubscribe();
        throw error;
      }
      return () => {
        stopped = true;
        unsubscribe();
        active?.();
      };
    });
  }

  registerFactory<
    N extends FactoryName,
    I extends Injection = {},
    L extends LocaleNamespace = never,
    S extends StoreDefinition = never,
    C extends SlotDeclarations = {},
  >(
    options: {
      name: N;
      scope: ScopeOf<N>;
      children?: C;
      slots?: { [K in keyof LocalProps<N>]: { scope: LocalScope<N, K> } };
    } & RegistrationProps<I, L, S, ScopeOf<N>>,
    view: ComponentType<
      Omit<FactoryComponentPropsOf<N>, keyof PropsRenderSlots> &
        PropsRenderSlots<keyof C & SlotName> &
        PropsScope<ScopeOf<N>> &
        InjectFace<I> &
        PropsLocale<L> &
        PropsStore<S>
    >,
  ) {
    const caller = Service.caller(this);
    const registrant = entryFiber(caller)?.entry?.options.id;
    return caller.effect(() => {
      const remove = this.core.declare(options.name, 'factory', options.scope);
      try {
        const unregister = this.core.register(options.name, view, options, registrant);
        return () => {
          unregister();
          remove();
        };
      } catch (error) {
        remove();
        throw error;
      }
    });
  }

  register<
    N extends SlotName,
    M = unknown,
    I extends Injection = {},
    L extends LocaleNamespace = never,
    S extends Store = never,
    C extends SlotDeclarations = {},
  >(
    options: { name: N } & SlotOptions<N, M> & { children?: C } & RegistrationProps<I, L, S, ScopeOf<N>>,
    View: ComponentType<
      Omit<SlotComponentPropsOf<N, NoInfer<M>>, keyof PropsRenderSlots> &
        PropsRenderSlots<keyof C & SlotName> &
        PropsScope<ScopeOf<N>> &
        InjectFace<I> &
        PropsLocale<L> &
        PropsStore<S>
    >,
  ) {
    const caller = Service.caller(this);
    const registrant = entryFiber(caller)?.entry?.options.id;
    return caller.effect(() => this.core.register(options.name, View, options, registrant));
  }
}
