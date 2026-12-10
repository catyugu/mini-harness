export const en = {
  maxTurns: 'Maximum turns per run',
  saveConfiguration: 'Save configuration',
  saved: 'Saved.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  maxTurns: '每次运行的最大轮数',
  saveConfiguration: '保存配置',
  saved: '已保存。',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    agent: keyof typeof en;
  }
}
