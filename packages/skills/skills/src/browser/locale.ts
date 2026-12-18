import type { LocaleDictOf } from '@mini-harness/client-locale/client';

export const en = {
  chooseSkill: 'Choose skill',
} as const;
export const zh = {
  chooseSkill: '选择技能',
} satisfies LocaleDictOf<'skills'>;
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    skills: keyof typeof en;
  }
}
