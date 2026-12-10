export const en = {
  defaultMode: 'Default sending mode',
  defaultDescription: 'Default handling of new messages while the agent is running.',
  steer: 'Steer',
  interrupt: 'Interrupt',
  queue: 'Queue',
  sendWith: 'Send with {mode}',
  messageMode: 'Message sending mode',
} as const;
export const zh: Record<keyof typeof en, string> = {
  defaultMode: '默认发送模式',
  defaultDescription: '智能体运行时，默认如何处理新消息。',
  steer: '引导',
  interrupt: '中断',
  queue: '排队',
  sendWith: '以{mode}模式发送',
  messageMode: '消息发送模式',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    'sending-mode': keyof typeof en;
  }
}
