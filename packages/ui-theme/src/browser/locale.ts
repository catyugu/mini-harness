export const en = {} as const;
export const zh: Record<keyof typeof en, string> = {};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    theme: keyof typeof en;
  }
}
