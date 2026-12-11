export const en = {
  display: 'Display',
  interaction: 'Interaction',
  notifications: 'Notifications',
  data: 'Data',
  updates: 'Updates',
  closeSettings: 'Close settings',
  settingsSections: 'Settings sections',
  allSettings: 'All settings',
} as const;
export const zh: Record<keyof typeof en, string> = {
  display: '显示',
  interaction: '交互',
  notifications: '通知',
  data: '数据',
  updates: '更新',
  closeSettings: '关闭设置',
  settingsSections: '设置分类',
  allSettings: '全部设置',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    settings: keyof typeof en;
  }
}
