export const en = {
  defaultMode: 'Default approval mode',
  timeout: 'Approval timeout (ms)',
} as const;
export const zh: Record<keyof typeof en, string> = {
  defaultMode: '默认审批模式',
  timeout: '审批超时（毫秒）',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'approval-settings': keyof typeof en;
  }
}
