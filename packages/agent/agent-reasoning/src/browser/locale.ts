export const en = { reasoning: 'Thinking' } as const;
export const zh: Record<keyof typeof en, string> = { reasoning: '思考中' };
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    reasoning: keyof typeof en;
  }
}
