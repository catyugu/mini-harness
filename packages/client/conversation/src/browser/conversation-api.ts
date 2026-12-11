import type { ComposerContext, ComposerBarContext } from './composer-api.ts';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';

export interface ConversationContext extends ComposerBarContext {
  hideChrome?: boolean;
  /** Omit for occurrence-owned navigation; supply with onViewSelected for controlled navigation. */
  view?: string;
  onViewSelected?(view: string): void;
  /** The occurrence owner decides which workspace or Session to show. */
  onWorkspaceSelected?: ((workspaceId: string) => void | Promise<void>) | undefined;
}
export interface ConversationFocusMap {
  'tool-call': { callId: string };
  request: { turn: number; step: number };
}
export type ConversationFocus = {
  [K in keyof ConversationFocusMap]: { kind: K } & ConversationFocusMap[K];
}[keyof ConversationFocusMap];
export interface ConversationViewRequest {
  view: string;
  focus: ConversationFocus;
}
export interface ConversationViewContext extends ComposerContext {
  viewRequest: ConversationViewRequest | null;
  openView(view: string, focus?: ConversationFocus): void;
  completeViewRequest(): void;
}
export interface ConversationViewMetadata {
  title: LocalizedText;
  accepts?: readonly (keyof ConversationFocusMap)[];
}
export interface ConversationViewEntry {
  id: string;
  label: string;
  pinned: boolean;
  active: boolean;
}
export interface ConversationNavigation extends ConversationViewContext {
  selected: string | undefined;
  entries: readonly ConversationViewEntry[];
  setPinned(view: string, pinned: boolean): void;
}
export interface ConversationSessionContext extends ComposerContext {
  navigation: ConversationNavigation;
}
export interface WidthControls {
  wide: boolean;
  setWide(value: boolean): void;
}
declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'main.conversation': { kind: 'single'; scope: 'session-maybe'; props: ConversationContext };
    'conversation.session': { kind: 'single'; scope: 'session'; props: ConversationSessionContext };
    'conversation.header': {
      kind: 'single';
      scope: 'session-maybe';
      props: ComposerContext & { hideChrome?: boolean; navigation: ConversationNavigation };
    };
    'conversation.header.leading': { kind: 'single'; scope: 'root' };
    'conversation.session.header': {
      kind: 'single';
      scope: 'session';
      props: ConversationSessionContext;
    };
    'conversation.session.header.lineage': { kind: 'single'; scope: 'session' };
    'conversation.session.header.actions': { kind: 'list'; scope: 'session' };
    'conversation.session.header.utilities': { kind: 'list'; scope: 'session' };
    'conversation.session.header.corner': { kind: 'single'; scope: 'session' };
    'conversation.session.header.views.actions': {
      kind: 'list';
      scope: 'root';
      props: {
        entries: readonly ConversationViewEntry[];
        onOpen(view: string): void;
        onPinnedChange(view: string, pinned: boolean): void;
        onDismiss(): void;
      };
    };
    'conversation.view': {
      kind: 'list';
      scope: 'session';
      props: ConversationViewContext;
      metadata: ConversationViewMetadata;
    };
    'conversation.hero.frame': { kind: 'hoc'; scope: 'root'; props: { hero: boolean } };
    'conversation.hero.brand.mark': { kind: 'single'; scope: 'root'; props: { size: number } };
    'conversation.hero.workspace': {
      kind: 'single';
      scope: 'root';
      props: ComposerContext & Pick<ConversationContext, 'onWorkspaceSelected'>;
    };
    'conversation.hero.agentPreset': { kind: 'single'; scope: 'session-maybe'; props: ComposerContext };
    'conversation.hero.options': { kind: 'list'; scope: 'session'; props: ComposerContext };
  }
  interface SlotFactoryMap {
    'conversation.content': {
      scope: 'session-maybe';
      props: ConversationContext;
      slots: {
        views: { scope: 'session'; props: ConversationSessionContext };
        widthControls: { scope: 'root'; props: WidthControls };
      };
    };
  }
}
