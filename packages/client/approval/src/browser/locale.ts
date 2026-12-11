export const en = {
  defaultMode: 'Default approval mode',
  timeout: 'Approval timeout (ms)',
  standard: 'Ask when needed',
  automatic: 'Auto-approve',
  approval: 'Approval',
  deny: 'Deny',
  remaining: '{seconds} s remaining',
  once: 'Allow once',
  always: 'Always allow',
  session: 'Allow for session and forks',
  stopResponse: 'Stop response',
  saveConfiguration: 'Save configuration',
  saved: 'Saved.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  defaultMode: '默认审批模式',
  timeout: '审批超时（毫秒）',
  standard: '需要时询问',
  automatic: '自动批准',
  approval: '审批',
  deny: '拒绝',
  remaining: '剩余 {seconds} 秒',
  once: '允许一次',
  always: '始终允许',
  session: '允许此对话及分支',
  stopResponse: '停止回复',
  saveConfiguration: '保存配置',
  saved: '已保存。',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    approval: keyof typeof en;
    'approval-settings': keyof typeof en;
  }
}
