export const en = {
  workspaceFiles: 'Workspace files',
  browse: 'Browse files and folders.',
  empty: 'Empty directory',
  filePath: 'File path',
  refreshFiles: 'Refresh files',
  loadingFiles: 'Loading files…',
  noMatching: 'No matching files.',
  reference: 'Reference {name}/',
  emptyCompletion: 'This directory is empty.',
  truncatedEdit: '… Edit preview truncated.',
  searchFiles: 'Search files',
  showNavigator: 'Show file navigator',
  hideNavigator: 'Hide file navigator',
  resizeNavigator: 'Resize file navigator',
  noViewer: 'No viewer is available for this file.',
  emptyHidden: 'Only hidden entries remain.',
  truncated: 'Some entries were omitted.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  workspaceFiles: '工作区文件',
  browse: '浏览文件和文件夹。',
  empty: '空目录',
  filePath: '文件路径',
  refreshFiles: '刷新文件',
  loadingFiles: '正在加载文件…',
  noMatching: '没有匹配的文件。',
  reference: '引用 {name}/',
  emptyCompletion: '此目录为空。',
  truncatedEdit: '… 编辑预览已截断。',
  searchFiles: '搜索文件',
  showNavigator: '显示文件导航',
  hideNavigator: '隐藏文件导航',
  resizeNavigator: '调整文件导航宽度',
  noViewer: '此文件没有可用的查看器。',
  emptyHidden: '此目录仅有隐藏条目。',
  truncated: '部分条目未显示。',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    files: keyof typeof en;
  }
}
