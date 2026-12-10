import type { ComponentType, ReactNode } from 'react';
import type { ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import type { RecordViewProps } from './history-api.tsx';

export type ToolView = ToolDisplay & { streams?: Readonly<Record<string, string>> };
export type ToolParts = Partial<
  Record<
    'status' | 'summary' | 'input' | 'output' | 'action',
    (tool: ToolView, context: RecordViewProps) => ReactNode
  >
>;
export type ToolLabel = (tool: ToolView) => string | undefined;

declare module 'mini-harness/cordis' {
  interface Context {
    miniToolPresentation: {
      renderer(parts?: ToolParts): ComponentType<RecordViewProps>;
      registerLabel(kind: string, label: ToolLabel): () => void;
      getSnapshot(): ReadonlyMap<string, ToolLabel>;
      subscribe(listener: () => void): () => void;
    };
  }
}
