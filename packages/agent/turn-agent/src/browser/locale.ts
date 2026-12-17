export const en = {
  maxTurns: 'Maximum turns per run',
} as const;
export const zh: Record<keyof typeof en, string> = {
  maxTurns: '每次运行的最大轮数',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    agent: keyof typeof en;
  }
}
