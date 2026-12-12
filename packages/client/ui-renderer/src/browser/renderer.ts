import { createElement, type ComponentType } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import type {
  BoundProps,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
  PropsRenderSlots,
  RenderSlot,
  RenderSlotOptions,
  SlotChildren,
  SlotMap,
  SlotMetadata,
  SlotName,
  SlotOptions,
  SlotOutlet,
  SlotOwnerProps,
  SlotViewProps,
} from '@mini-harness/ui-slots/browser/api';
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

  private readonly renderSlot: RenderSlot = <N extends SlotName>(
    name: N,
    owner: Omit<SlotViewProps & SlotOwnerProps<N>, 'signal'>,
    options?: RenderSlotOptions,
  ) =>
    createElement(Slot<SlotViewProps & SlotOwnerProps<N>>, {
      outlet: this.core.outlet(name),
      owner,
      ...options,
    });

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
    View: ComponentType<P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots>,
    namespace: N,
    children?: SlotChildren,
  ): ComponentType<P> {
    const locale = this.locale;
    if (!locale) throw new Error('A localized view requires the locale service');
    return bindView(inject, View, { face: locale, namespace }, this.renderSlot, children);
  }

  declare<N extends SlotName>(
    name: N,
    kind: SlotMap[N]['kind'],
  ): SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>> {
    Service.caller(this).effect(() => this.core.declare(name, kind));
    return this.core.outlet(name);
  }

  outlet<N extends SlotName>(name: N) {
    return this.core.outlet(name);
  }

  register<N extends SlotName>(
    name: N,
    View: ComponentType<SlotViewProps & SlotOwnerProps<N>>,
    ...options: SlotMap[N]['kind'] extends 'keyed' ? [options: SlotOptions<N>] : [options?: SlotOptions<N>]
  ) {
    return Service.caller(this).effect(() => this.core.register(name, View, options[0]));
  }
}
