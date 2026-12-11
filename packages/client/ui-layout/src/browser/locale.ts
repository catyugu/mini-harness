export const en = {
  tabActions: 'Tab actions',
  panelActions: 'Panel actions',
  conversations: 'Conversations',
  resizeNavigation: 'Resize navigation sidebar',
  closeNavigation: 'Close navigation',
  dismissPanel: 'Dismiss workspace panel',
  toggleNavigation: 'Toggle navigation',
  moreConversationControls: 'More conversation controls',
  openPanel: 'Open workspace panel',
  workspacePanel: 'Workspace panel',
  resizePanel: 'Resize workspace panel',
  start: 'Start',
  workspaceTabs: 'Workspace tabs',
  closeTab: 'Close tab {title}',
  panelHome: 'Workspace panel home',
  closePanel: 'Close workspace panel',
  tabError: 'Could not display this tab.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  tabActions: '标签页操作',
  panelActions: '面板操作',
  conversations: '对话',
  resizeNavigation: '调整导航侧边栏宽度',
  closeNavigation: '关闭导航',
  dismissPanel: '关闭工作区面板',
  toggleNavigation: '切换导航',
  moreConversationControls: '更多对话操作',
  openPanel: '打开工作区面板',
  workspacePanel: '工作区面板',
  resizePanel: '调整工作区面板宽度',
  start: '开始',
  workspaceTabs: '工作区标签页',
  closeTab: '关闭标签页 {title}',
  panelHome: '工作区面板首页',
  closePanel: '关闭工作区面板',
  tabError: '无法显示此标签页。',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    layout: keyof typeof en;
  }
}
