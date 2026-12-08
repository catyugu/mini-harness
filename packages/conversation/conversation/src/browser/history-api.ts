import { actionFeedbackMs, iconButton, setIconButtonContent } from '@mini-harness/ui-components';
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
      readonly id: string;
      readonly messages: readonly ViewMessage[];
      readonly rawText: string;
    };

export interface MessageFooterContext {
  readonly signal: AbortSignal;
  readonly sessionId: string;
  readonly history: { readonly leafId: string | null } | undefined;
  readonly target: MessageFooterTarget;
}
export interface MessageFooterItem {
  id: string;
  order?: number;
  visible(context: MessageFooterContext): boolean;
  render(context: MessageFooterContext): HTMLElement;
}

export type MessageAction = Omit<MessageFooterItem, 'render'> & {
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
  return {
    id,
    order,
    visible,
    render(context) {
      const { signal } = context;
      const button = iconButton(label, icon, 'message-action');
      button.dataset.messageAction = id;
      let timer: number | undefined;
      const restore = () => setIconButtonContent(button, label, icon);
      signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      button.onclick = async () => {
        if (signal.aborted) return;
        clearTimeout(timer);
        restore();
        button.disabled = true;
        try {
          await run({ ...context });
          if (signal.aborted || successLabel === undefined) return;
          setIconButtonContent(button, successLabel, 'check');
          timer = window.setTimeout(restore, actionFeedbackMs);
        } catch (error) {
          if (signal.aborted) return;
          button.title = error instanceof Error ? error.message : String(error);
          button.setAttribute('aria-label', 'Action failed: ' + button.title);
        } finally {
          if (!signal.aborted) button.disabled = false;
        }
      };
      return button;
    },
  };
}

export type RecordRenderer = (
  record: LiveRecord,
  context: {
    sessionId: string;
    signal: AbortSignal;
    subscribe(listener: (record: LiveRecord) => void): void;
  },
) => HTMLElement | undefined;

declare module 'mini-harness/cordis' {
  interface Context {
    miniMessages: MessageContributions;
  }
}

export interface MessageContributions {
  footerItems(): MessageFooterItem[];
  subscribe(listener: () => void, signal: AbortSignal): void;
  recordRenderer(plugin: string, kind: string): RecordRenderer | undefined;
  renderRecord(
    render: RecordRenderer | undefined,
    record: LiveRecord,
    context: { sessionId: string; signal: AbortSignal },
  ): { node: HTMLElement; update(record: LiveRecord): void } | undefined;
  registerRecord(plugin: string, kind: string, render: RecordRenderer, priority?: number): () => void;
  registerFooterItem(item: MessageFooterItem): () => void;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.history': { kind: 'single' };
  }
}
