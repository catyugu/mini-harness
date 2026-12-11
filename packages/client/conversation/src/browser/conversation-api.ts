import type { ComposerContext } from './composer-api.ts';

export interface ConversationContext extends ComposerContext {
  hideChrome?: boolean;
  view?: string;
}
interface WidthControls {
  wide: boolean;
  setWide(value: boolean): void;
}
declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'main.conversation': { kind: 'single'; scope: 'session-maybe'; props: ConversationContext };
    'conversation.session': { kind: 'single'; scope: 'session'; props: ConversationContext };
    'conversation.header': { kind: 'single'; scope: 'session-maybe'; props: ConversationContext };
    'conversation.header.leading': { kind: 'single'; scope: 'root' };
    'conversation.session.header': {
      kind: 'single';
      scope: 'session';
      props: ConversationContext & { hideChrome: boolean };
    };
    'conversation.session.header.lineage': { kind: 'single'; scope: 'session' };
    'conversation.session.header.actions': { kind: 'list'; scope: 'session' };
    'conversation.session.header.utilities': { kind: 'list'; scope: 'session' };
    'conversation.session.header.corner': { kind: 'single'; scope: 'session' };
    'conversation.session.header.views.actions': { kind: 'list'; scope: 'root'; props: WidthControls };
    'conversation.view': { kind: 'list'; scope: 'session'; props: ConversationContext };
    'conversation.hero.frame': { kind: 'hoc'; scope: 'root'; props: ComposerContext };
    'conversation.hero.brand.mark': { kind: 'single'; scope: 'root' };
    'conversation.hero.workspace': { kind: 'single'; scope: 'root'; props: ComposerContext };
    'conversation.hero.agentPreset': { kind: 'single'; scope: 'session-maybe'; props: ComposerContext };
    'conversation.hero.options': { kind: 'list'; scope: 'session'; props: ComposerContext };
  }
  interface SlotFactoryMap {
    'conversation.content': {
      scope: 'session-maybe';
      props: ConversationContext;
      slots: {
        views: { scope: 'session'; props: ConversationContext };
        widthControls: { scope: 'root'; props: WidthControls };
      };
    };
  }
}
