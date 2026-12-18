import type { LocaleDictOf } from '@catyugu/mini-harness/client-locale/client';

export const en = { title: 'Example workbench', input: 'Workbench input', send: 'Send' };
export const zh = {
  title: '示例工作台',
  input: '工作台输入',
  send: '发送',
} satisfies LocaleDictOf<'example-workbench'>;

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-workbench': keyof typeof en;
  }
}
