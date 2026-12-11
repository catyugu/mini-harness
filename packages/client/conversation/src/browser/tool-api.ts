import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { ToolDisplay } from '@mini-harness/conversation/tool-record';
import type { RecordContext, RecordViewProps } from './history-api.tsx';

export type ToolView = ToolDisplay & { streams?: Readonly<Record<string, string>> };
export interface ToolViewProps extends RecordViewProps {
  tool: ToolView;
}
export interface ToolLabels {
  title?: LocalizedText;
  input?(tool: ToolView): string | undefined;
  summary?(tool: ToolView): string | undefined;
  diagnostics?(tool: ToolView): string | undefined;
}
type ToolPart = { scope: 'session'; props: RecordContext & { tool: ToolView } };

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'tool.call.toolview': { kind: 'keyed'; scope: 'session'; props: RecordContext; metadata: ToolLabels };
    'tool.call.images': { kind: 'single'; scope: 'session'; props: { tool: ToolView } };
  }
  interface SlotFactoryMap {
    'tool.call.card': {
      scope: 'session';
      props: RecordContext;
      slots: {
        title: ToolPart;
        status: ToolPart;
        summary: ToolPart;
        input: ToolPart;
        output: ToolPart;
        action: ToolPart;
      };
    };
  }
}
