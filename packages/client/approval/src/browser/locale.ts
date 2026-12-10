export const en = {
  defaultMode: 'Default approval mode',
  timeout: 'Approval timeout (ms)',
  standard: 'Ask when needed',
  automatic: 'Auto-approve',
  approval: 'Approval',
  deny: 'Deny',
  once: 'Allow once',
  session: 'Allow for session and forks',
  stopResponse: 'Stop response',
  saveConfiguration: 'Save configuration',
  saved: 'Saved.',
  expiresIn: 'Expires in {seconds} s',
} as const;
export const zh: Record<keyof typeof en, string> = {
  defaultMode: '默认审批模式',
  timeout: '审批超时（毫秒）',
  standard: '需要时询问',
  automatic: '自动批准',
  approval: '审批',
  deny: '拒绝',
  once: '允许一次',
  session: '允许此对话及分支',
  stopResponse: '停止回复',
  saveConfiguration: '保存配置',
  saved: '已保存。',
  expiresIn: '{seconds} 秒后过期',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    approval: keyof typeof en;
    'approval-settings': keyof typeof en;
  }
}
