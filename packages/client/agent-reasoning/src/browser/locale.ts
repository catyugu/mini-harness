export const en = { reasoning: 'Reasoning' } as const;
export const zh: Record<keyof typeof en, string> = { reasoning: '思考过程' };
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    reasoning: keyof typeof en;
  }
}
