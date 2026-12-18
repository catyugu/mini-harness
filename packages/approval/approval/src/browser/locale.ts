export const en = {
  approval: 'Approval',
  deny: 'Deny',
  remaining: '{seconds} s remaining',
  once: 'Allow once',
  session: 'Allow for session and forks',
} as const;
export const zh: import('@mini-harness/client-locale/client').LocaleDictOf<'approval'> = {
  approval: '审批',
  deny: '拒绝',
  remaining: '剩余 {seconds} 秒',
  once: '允许一次',
  session: '允许此对话及分支',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    approval: keyof typeof en;
  }
}
