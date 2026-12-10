export const en = {
  changes: 'Git changes',
  inspect: 'Inspect changes in this repository.',
  refreshTitle: 'Refresh {title}',
  truncatedDiff: '… Diff is truncated.',
  untracked: 'Untracked',
  status: 'Staged: {staged}, working tree: {working}',
  noChanges: 'No Git changes.',
  truncatedStatus: 'Git status is truncated.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  changes: 'Git 更改',
  inspect: '查看此仓库中的更改。',
  refreshTitle: '刷新 {title}',
  truncatedDiff: '… 差异已截断。',
  untracked: '未跟踪',
  status: '暂存区：{staged}，工作区：{working}',
  noChanges: '没有 Git 更改。',
  truncatedStatus: 'Git 状态已截断。',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    git: keyof typeof en;
  }
}
