import { createElement, type ReactElement } from 'react';
import { Service, type Context } from '@mini-harness/cordis';
import type { LocaleFace, SlotName, SlotPort, SlotMetadata, SlotComponentPropsOf } from '../index.ts';
import type { SlotOutlet } from './composition-types.ts';
import { entryFiber } from '@mini-harness/cordis-loader';
import { SlotCore } from './registry.ts';
import { Slot } from './slot.tsx';

/** Renderer service attaches plugin lifetimes and binds observables to React. */
export function createSlotRegistry(ctx: Context) {
  const core = new SlotCore(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let locale: LocaleFace | undefined;
  const outlet = <N extends SlotName>(name: N): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>> =>
    core.outlet(name);
  return {
    outlet,
    renderRoot() {
      return createElement(Slot<SlotComponentPropsOf<'app.root'>>, {
        core,
        outlet: outlet('app.root'),
        ...(locale ? { locale } : {}),
      });
    },

    installLocale(face) {
      Service.caller(this).effect(() => {
        if (locale) throw new Error('Locale renderer is already installed');
        locale = face;
        return () => {
          locale = undefined;
        };
      });
    },

    declare(name, kind, scope) {
      Service.caller(this).effect(() => core.declare(name, kind, scope));
      return outlet(name);
    },

    inject(name, callback) {
      const caller = Service.caller(this);
      return caller.effect(() => {
        let active: (() => unknown) | undefined;
        let declaration: object | undefined;
        let stopped = false;
        const reconcile = () => {
          if (stopped) return;
          const next = core.specification(name);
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
        const unsubscribe = core.outlet(name).subscribe(reconcile);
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
    },

    registerFactory(options, view) {
      const caller = Service.caller(this);
      const registrant = entryFiber(caller)?.entry?.options.id;
      return caller.effect(() => {
        const remove = core.declare(options.name, 'factory', options.scope);
        try {
          const unregister = core.register(options.name, view, options, registrant);
          return () => {
            unregister();
            remove();
          };
        } catch (error) {
          remove();
          throw error;
        }
      });
    },

    register(options, View) {
      const caller = Service.caller(this);
      const registrant = entryFiber(caller)?.entry?.options.id;
      return caller.effect(() => core.register(options.name, View, options, registrant));
    },
  } satisfies SlotPort & { renderRoot(): ReactElement };
}
