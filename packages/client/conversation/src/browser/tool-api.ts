import type { ReactNode } from 'react';
import type { ToolDisplay } from '@mini-harness/conversation/tool-record';
import type { RecordViewProps } from './history-api.tsx';

export type ToolView = ToolDisplay & { streams?: Readonly<Record<string, string>> };
export type ToolPartProps = RecordViewProps & { tool: ToolView; children: ReactNode };
export type ToolLabel = (tool: ToolView) => string | undefined;

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.tool-view': { kind: 'keyed'; props: RecordViewProps };
  }
  interface SlotFactoryMap {
    'conversation.tool-card': {
      props: Omit<RecordViewProps, 'signal'>;
      slots: {
        status: ToolPartProps;
        summary: ToolPartProps;
        input: ToolPartProps;
        output: ToolPartProps;
      };
    };
  }
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniToolLabels: {
      register(kind: string, label: ToolLabel): () => void;
      getSnapshot(): ReadonlyMap<string, ToolLabel>;
      subscribe(listener: () => void): () => void;
    };
  }
}
