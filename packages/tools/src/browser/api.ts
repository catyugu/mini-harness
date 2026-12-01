import type { ToolView } from '../shared/record.ts';
export type { ToolView } from '../shared/record.ts';

export type ToolPlacement = 'body' | 'action' | 'summary' | 'status' | 'input' | 'diagnostics';
export type ToolRenderer = (tool: ToolView, signal: AbortSignal) => HTMLElement | undefined;

export interface ToolViews {
  render(tool: ToolView, signal: AbortSignal, placement?: ToolPlacement): HTMLElement | undefined;
  register(name: string, render: ToolRenderer, placement?: ToolPlacement, priority?: number): () => void;
  subscribe(listener: (name: string) => void, signal: AbortSignal): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniToolViews: ToolViews;
  }
}
