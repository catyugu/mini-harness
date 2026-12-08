import type { ReactElement } from 'react';

export { Slot } from './slot.tsx';

/** Plugins declare their own slot names via TypeScript module augmentation. */
export interface SlotMap {}
export type SlotName = keyof SlotMap & string;
export type SlotKind = 'single' | 'list';
export interface SlotMount {
  node: HTMLElement;
  dispose?(): void;
}
export type SlotRenderer = (signal: AbortSignal) => HTMLElement | SlotMount;

export interface SlotEntry {
  readonly id: number;
  readonly view: ReactElement;
}

export interface SlotOptions {
  key?: string;
  order?: number;
  /** Higher priority wins for the same key. Equal priorities conflict. */
  priority?: number;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSlots: {
      declare(name: SlotName, kind?: SlotKind): () => void;
      snapshot(name: SlotName): readonly SlotEntry[];
      subscribe(name: SlotName, listener: () => void): () => void;
      // DOM outlets and contributions remain only until their consumers are migrated.
      define(
        name: SlotName,
        outlet: HTMLElement | ((nodes: readonly HTMLElement[]) => void),
        kind?: SlotKind,
      ): () => void;
      register(
        name: SlotName,
        contribution: ReactElement | HTMLElement | SlotRenderer,
        options?: SlotOptions,
      ): () => void;
    };
  }
}
