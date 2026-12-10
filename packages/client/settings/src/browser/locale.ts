export const en = {
  closeSettings: 'Close settings',
  settingsSections: 'Settings sections',
  allSettings: 'All settings',
} as const;
export const zh: Record<keyof typeof en, string> = {
  closeSettings: '关闭设置',
  settingsSections: '设置分类',
  allSettings: '全部设置',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    settings: keyof typeof en;
  }
}
