export const en = {
  description: 'How new messages are delivered while the agent is running.',
  steer: 'Steer',
  interrupt: 'Interrupt',
  queue: 'Queue',
  messageMode: 'Message sending mode',
} as const;
export const zh: Record<keyof typeof en, string> = {
  description: '智能体运行时如何递送新消息。',
  steer: '引导',
  interrupt: '中断',
  queue: '排队',
  messageMode: '消息发送模式',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    'sending-mode': keyof typeof en;
  }
}
