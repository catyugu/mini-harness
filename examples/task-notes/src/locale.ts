import type { LocaleDictOf } from '@catyugu/mini-harness/client-locale/client';

export const en = { saved: 'Saved to task notes', label: 'Task note label' } as const;
export const zh = {
  saved: '已保存到任务笔记',
  label: '任务笔记标签',
} satisfies LocaleDictOf<'example-notes'>;

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-notes': keyof typeof en;
  }
}
