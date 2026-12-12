import type { ComponentType } from 'react';
import { Service } from 'mini-harness/cordis';
import type {
  BoundProps,
  Injection,
  LocaleFace,
  LocaleNamespace,
  PropsLocale,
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

/** Renderer service attaches plugin lifetimes and binds observables to React. */
export class SlotRegistry {
  private readonly core = new SlotCore();
  private locale?: LocaleFace;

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
    View: ComponentType<P & BoundProps<I> & PropsLocale<N>>,
    namespace: N,
    children?: SlotChildren,
  ): ComponentType<P> {
    const locale = this.locale;
    if (!locale) throw new Error('A localized view requires the locale service');
    return bindView(inject, View, { face: locale, namespace }, children);
  }

  declare<N extends SlotName>(
    name: N,
    kind: SlotMap[N]['kind'],
  ): SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>> {
    const caller = Service.caller(this);
    let outlet!: SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>>;
    caller.effect(() => {
      const declaration = this.core.declare(name, kind, (error) => caller.logger.error(error));
      outlet = declaration.outlet;
      return declaration.dispose;
    });
    return outlet;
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
