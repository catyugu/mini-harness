import { createElement, type ComponentType, type FunctionComponent } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import type {
  BoundProps,
  FactoryComponentPropsOf,
  FactoryName,
  FactoryInput,
  FactoryRenderOptions,
  PropsRenderFactorySlots,
  RenderFactorySlot,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
  PropsRenderSlots,
  RenderSlot,
  RenderSlotOptions,
  SlotDeclarations,
  SlotComponentPropsOf,
  SlotMap,
  SlotMetadata,
  SlotName,
  SlotOptions,
  SlotOutlet,
  SlotRenderOwner,
} from '@mini-harness/ui-slots/browser/api';
import { entryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { SlotCore } from '@mini-harness/ui-slots/browser/core';
import { bindView } from './bind.tsx';
import { FactorySlot, Slot } from './slot.tsx';

/** Renderer service attaches plugin lifetimes and binds observables to React. */
export class SlotRegistry {
  private readonly core: SlotCore;
  private locale?: LocaleFace;

  constructor(ctx: Context) {
    this.core = new SlotCore(ctx.fiber.signal, (error) => ctx.logger.error(error));
  }

  readonly renderSlot: RenderSlot = <N extends SlotName>(
    name: N,
    owner: SlotRenderOwner<N>,
    options?: RenderSlotOptions,
  ) =>
    createElement(Slot<SlotComponentPropsOf<N>>, {
      composition: this.composition,
      outlet: this.outlet(name),
      owner,
      ...options,
    });

  private readonly renderFactorySlot: RenderFactorySlot = <N extends FactoryName>(
    name: N,
    owner: FactoryInput<N>,
    options?: FactoryRenderOptions<N>,
  ) =>
    createElement(FactorySlot<N>, {
      composition: this.composition,
      outlet: this.core.outlet<FactoryComponentPropsOf<N>, unknown>(name),
      owner,
      ...options,
    });

  private readonly composition = { renderSlot: this.renderSlot, renderFactorySlot: this.renderFactorySlot };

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
    return bindView(inject, View, { face: locale, namespace }, this.renderSlot, this.renderFactorySlot);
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
    return Service.caller(this).effect(() => {
      const remove = this.core.declare(name, 'factory');
      try {
        const unregister = this.core.register(name, view, options);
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

  register<N extends SlotName>(
    name: N,
    View: ComponentType<SlotComponentPropsOf<N>>,
    ...options: SlotMap[N]['kind'] extends 'keyed' | 'list'
      ? [options: SlotOptions<N>]
      : [options?: SlotOptions<N>]
  ) {
    const caller = Service.caller(this);
    const registrant = entryFiber(caller)?.entry?.options.id;
    return caller.effect(() => this.core.register(name, View, options[0], registrant));
  }
}
