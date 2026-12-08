import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import { actionFeedbackMs, IconButton } from '@mini-harness/ui-components';
import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';
import type { LiveRecord } from '@mini-harness/conversation-execution/stream';
import type { ViewMessage } from '@mini-harness/conversation-execution/message';

export type MessageFooterTarget =
  | {
      readonly type: 'user-message';
      readonly message: Extract<ViewMessage, { role: 'user' }>;
      readonly rawText: string;
    }
  | {
      readonly type: 'assistant-turn';
      readonly messages: readonly [
        Extract<ViewMessage, { role: 'assistant' }>,
        ...Extract<ViewMessage, { role: 'assistant' }>[],
      ];
      readonly rawText: string;
    };

export interface MessageFooterContext {
  readonly signal: AbortSignal;
  readonly sessionId: string;
  readonly leafId: string | null;
  readonly target: MessageFooterTarget;
}
export interface MessageFooterItem {
  id: string;
  order?: number;
  View: ComponentType<MessageFooterContext>;
}

export type MessageAction = Omit<MessageFooterItem, 'View'> & {
  visible(context: MessageFooterContext): boolean;
  label: string;
  successLabel?: string;
  icon: PluginIcon;
  run(context: MessageFooterContext): void | Promise<void>;
};

export function actionControl({
  id,
  order,
  visible,
  label,
  successLabel,
  icon,
  run,
}: MessageAction): MessageFooterItem {
  function Control(context: MessageFooterContext) {
      const { signal } = context;
      const [pending, setPending] = useState(false);
      const [feedback, setFeedback] = useState<{ label: string; title?: string; icon?: PluginIcon }>();
      const timer = useRef<number>(undefined);
      useEffect(() => () => clearTimeout(timer.current), []);
      return (
        <IconButton
          label={feedback?.label ?? label}
          title={feedback?.title ?? feedback?.label ?? label}
          name={feedback?.icon ?? icon}
          className="message-action"
          data-message-action={id}
          disabled={pending}
          onClick={async () => {
            if (signal.aborted) return;
            clearTimeout(timer.current);
            setFeedback(undefined);
            setPending(true);
            try {
              await run(context);
              if (signal.aborted || successLabel === undefined) return;
              setFeedback({ label: successLabel, icon: 'check' });
              timer.current = window.setTimeout(() => setFeedback(undefined), actionFeedbackMs);
            } catch (error) {
              if (signal.aborted) return;
              const title = error instanceof Error ? error.message : String(error);
              setFeedback({ label: 'Action failed: ' + title, title });
            } finally {
              if (!signal.aborted) setPending(false);
            }
          }}
        />
      );
  }
  return { id, order, View: (context) => visible(context) ? <Control {...context} /> : null };
}

export interface MessageFooterContribution extends MessageFooterItem {
  instance: number;
  signal: AbortSignal;
}

export interface RecordViewProps {
  readonly record: LiveRecord;
  readonly sessionId: string;
  readonly signal: AbortSignal;
}

export interface RecordContribution {
  id: number;
  View: ComponentType<RecordViewProps>;
  signal: AbortSignal;
}

export type ToolLabel = (tool: ToolDisplay) => string | undefined;

declare module 'mini-harness/cordis' {
  interface Context {
    miniMessages: MessageContributions;
  }
}

export interface MessageContributions {
  footerItems(): readonly MessageFooterContribution[];
  subscribe(listener: () => void): () => void;
  recordRenderer(plugin: string, kind: string): RecordContribution | undefined;
  registerRecord(
    plugin: string,
    kind: string,
    view: ComponentType<RecordViewProps>,
    priority?: number,
  ): () => void;
  registerToolLabel(kind: string, label: ToolLabel): () => void;
  toolLabel(kind: string, tool: ToolDisplay): string | undefined;
  registerFooterItem(item: MessageFooterItem): () => void;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.history': { kind: 'single' };
  }
}
