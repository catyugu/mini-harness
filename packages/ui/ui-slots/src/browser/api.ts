import type { ComponentType } from 'react';

/** Plugins declare their own slot names via TypeScript module augmentation. */
export interface SlotMap {
  'app.root': { kind: 'single' };
}
export type SlotName = keyof SlotMap & string;
export type SlotKind = 'single' | 'list';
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
      register(name: SlotName, view: ComponentType<SlotViewProps>, options?: SlotOptions): () => void;
    };
  }
}
