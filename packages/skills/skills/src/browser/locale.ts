import type { LocaleDictOf } from '@mini-harness/client-locale';

export const en = {
  chooseSkill: 'Choose skill',
} as const;
export const zh: LocaleDictOf<'skills'> = {
  chooseSkill: '选择技能',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    skills: keyof typeof en;
  }
}
