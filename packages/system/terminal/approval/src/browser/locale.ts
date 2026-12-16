export const en = {
  defaultMode: 'Default approval mode',
  timeout: 'Approval timeout (ms)',
  standard: 'Ask when needed',
  automatic: 'Full trust',
  approval: 'Approval',
  deny: 'Deny',
  remaining: '{seconds} s remaining',
  once: 'Allow once',
  session: 'Allow for session and forks',
  stop: 'Stop',
  saveConfiguration: 'Save approval settings',
  saved: 'Saved.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  defaultMode: '默认审批模式',
  timeout: '审批超时（毫秒）',
  standard: '需要时询问',
  automatic: '完全信任',
  approval: '审批',
  deny: '拒绝',
  remaining: '剩余 {seconds} 秒',
  once: '允许一次',
  session: '允许此对话及分支',
  stop: '停止',
  saveConfiguration: '保存审批设置',
  saved: '已保存。',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    approval: keyof typeof en;
    'approval-settings': keyof typeof en;
  }
}
