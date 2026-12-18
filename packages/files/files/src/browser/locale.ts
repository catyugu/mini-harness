import type { LocaleDictOf } from '@mini-harness/client-locale/client';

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
} as const;
export const zh = {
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
} satisfies LocaleDictOf<'files'>;
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    files: keyof typeof en;
  }
}
