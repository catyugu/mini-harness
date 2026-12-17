import type { SlotOptions } from '@mini-harness/ui-slots';
import type { ViewMessage } from '@mini-harness/transcript-view';
import type { LiveRecord } from '@mini-harness/record-presentation';

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'conversation.composer': { kind: 'list'; scope: 'optional-resource' };
    'conversation.composer-body': { kind: 'list'; scope: 'optional-resource' };
    'conversation.user-content': {
      kind: 'list';
      scope: 'resource';
      props: { parts: Readonly<Record<string, unknown>> };
    };
    'conversation.composer-policy': { kind: 'single'; scope: 'optional-resource' };
    'conversation.composer-submit': {
      kind: 'single';
      scope: 'optional-resource';
      props: { disabled: boolean; label: string };
    };
    'conversation.composer-primary': { kind: 'single'; scope: 'optional-resource' };
    'conversation.composer-header': { kind: 'list'; scope: 'optional-resource' };
    'conversation.composer-footer': { kind: 'list'; scope: 'optional-resource' };
    'conversation.editor': {
      kind: 'chain';
      scope: 'optional-resource';
      props: { running: boolean; hasInput: boolean };
    };
    'conversation.hero.frame': { kind: 'hoc'; scope: 'optional-resource'; props: { hero: boolean } };
  }
}

export type EditorSelection = SlotOptions<'conversation.editor'>['select'];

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

export interface RecordPlacement {
  placement: 'turn' | 'standalone';
}

export interface RecordViewProps {
  readonly record: LiveRecord;
  readonly signal: AbortSignal;
}

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'workspace.welcome': { kind: 'single'; scope: 'root' };
    'conversation.history': { kind: 'single'; scope: 'resource' };
    'conversation.record': {
      kind: 'keyed';
      scope: 'resource';
      props: Pick<RecordViewProps, 'record'>;
      metadata?: RecordPlacement;
    };
    'conversation.message-footer': {
      kind: 'list';
      scope: 'resource';
      props: Omit<MessageFooterContext, 'signal' | 'sessionId'>;
    };
  }
}
