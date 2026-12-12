import { createElement, type ComponentType, type FunctionComponent } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import type {
  BoundProps,
  FactoryComponentPropsOf,
  FactoryName,
  PropsRenderFactorySlots,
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
} from '@mini-harness/ui-slots/browser/api';
import { entryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { SlotCore } from '@mini-harness/ui-slots/browser/core';
import { bindView } from './bind.tsx';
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

  bind<P extends object, I extends Injection, N extends LocaleNamespace>(
    inject: (owner: P, viewSignal: AbortSignal) => I,
    View: ComponentType<P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots & PropsRenderFactorySlots>,
    namespace: N,
  ): FunctionComponent<P> {
    const locale = this.locale;
    if (!locale) throw new Error('A localized view requires the locale service');
    return bindView(inject, View, { face: locale, namespace });
  }

  declare<N extends SlotName>(
    name: N,
    kind: SlotMap[N]['kind'],
  ): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>> {
    Service.caller(this).effect(() => this.core.declare(name, kind));
    return this.outlet(name);
  }

  outlet<N extends SlotName>(name: N): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>> {
    return this.core.outlet(name);
  }

  registerFactory<N extends FactoryName>(
    name: N,
    view: ComponentType<FactoryComponentPropsOf<N>>,
    options?: { children?: SlotDeclarations },
  ) {
    const caller = Service.caller(this);
    const registrant = entryFiber(caller)?.entry?.options.id;
    return caller.effect(() => {
      const remove = this.core.declare(name, 'factory');
      try {
        const unregister = this.core.register(name, view, options, registrant);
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

  register<N extends SlotName, M = unknown>(
    name: N,
    View: ComponentType<SlotComponentPropsOf<N, NoInfer<M>>>,
    ...options: SlotMap[N]['kind'] extends 'single'
      ? [options?: SlotOptions<N, M>]
      : [options: SlotOptions<N, M>]
  ) {
    const caller = Service.caller(this);
    const registrant = entryFiber(caller)?.entry?.options.id;
    return caller.effect(() => this.core.register(name, View, options[0], registrant));
  }
}
