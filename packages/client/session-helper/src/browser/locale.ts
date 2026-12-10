export const en = {
  copyMessage: 'Copy message',
  editMessage: 'Edit message',
  forkHere: 'Fork conversation here',
} as const;
export const zh: Record<keyof typeof en, string> = {
  copyMessage: '复制消息',
  editMessage: '编辑消息',
  forkHere: '从此处分支对话',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    sessionHelper: keyof typeof en;
  }
}
