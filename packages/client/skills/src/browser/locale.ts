export const en = {
  chooseSkill: 'Choose skill',
} as const;
export const zh: Record<keyof typeof en, string> = {
  chooseSkill: '选择技能',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    skills: keyof typeof en;
  }
}
