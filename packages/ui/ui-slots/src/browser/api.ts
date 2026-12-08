import type { ComponentType } from 'react';

/** Application shell contributed by the selected layout plugin. */
/** Plugins declare their own slot names via TypeScript module augmentation. */
export interface SlotMap {
  'app.root': { kind: 'single' };
}
export type SlotName = keyof SlotMap & string;
export type SlotKind = 'single' | 'list';
export interface SlotMount {
  node: HTMLElement;
  dispose?(): void;
}
export type SlotRenderer = (signal: AbortSignal) => HTMLElement | SlotMount;

export interface SlotViewProps {
  signal: AbortSignal;
}

export interface SlotView extends SlotViewProps {
  id: number;
  View: ComponentType<SlotViewProps>;
}

export interface SlotOutlet {
  subscribe(listener: () => void): () => void;
  getSnapshot(): readonly SlotView[];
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
      declare(name: SlotName, kind: SlotKind): SlotOutlet;
      registerView(name: SlotName, view: ComponentType<SlotViewProps>, options?: SlotOptions): () => void;
      define(
        name: SlotName,
        outlet: HTMLElement | ((nodes: readonly HTMLElement[]) => void),
        kind?: SlotKind,
      ): () => void;
      register(name: SlotName, contribution: HTMLElement | SlotRenderer, options?: SlotOptions): () => void;
    };
  }
}
