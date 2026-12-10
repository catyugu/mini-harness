export const en = {
  normal: 'Normal',
  readOnly: 'Read-only',
  useEnabled: 'Use enabled tools',
  hideTools: 'Hide tools requiring normal access',
  unavailable: 'Unavailable',
  accessLabel: 'Tool access: {label}',
  inheritedLabel: 'Tool access: Read-only (parent conversation)',
  toolAccess: 'Tool access',
  restricted: 'Restricted by a parent conversation',
  modeUnavailable: 'Conversation permissions are unavailable',
} as const;
export const zh: Record<keyof typeof en, string> = {
  normal: '正常',
  readOnly: '只读',
  useEnabled: '使用已启用的工具',
  hideTools: '隐藏需要正常权限的工具',
  unavailable: '不可用',
  accessLabel: '工具权限：{label}',
  inheritedLabel: '工具权限：只读（继承自父对话）',
  toolAccess: '工具权限',
  restricted: '受父对话限制',
  modeUnavailable: '对话权限不可用',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    permissions: keyof typeof en;
  }
}
