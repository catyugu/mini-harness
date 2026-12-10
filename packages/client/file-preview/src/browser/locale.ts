export const en = {
  downloadFile: 'Download file',
  copyFile: 'Copy file',
  relativeWorkspace: 'Relative links require a workspace file.',
  loadingFile: 'Loading file…',
  previewUnavailable: 'Preview unavailable for this file.',
  byteLimit: 'Preview shows the first 512 KiB.',
  browseUnavailable: 'Workspace file browsing is unavailable.',
  viewRendered: 'View rendered',
  viewSource: 'View source',
  refreshFile: 'Refresh file',
  browseDirectory: 'Browse directory',
  mediaFailed: 'This media could not be played.',
  loadingPreview: 'Loading preview…',
  noMedia: 'This file has no media preview.',
  fitWindow: 'Fit to window',
  actualSize: 'Actual size',
  closePreview: 'Close preview',
  lineLimit: '… Preview shows the first 5,000 lines.',
  invalidLink: 'Invalid link encoding.',
  anchorsUnsupported: 'Document anchors are not supported.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  downloadFile: '下载文件',
  copyFile: '复制文件',
  relativeWorkspace: '相对链接需要基于工作区文件。',
  loadingFile: '正在加载文件…',
  previewUnavailable: '此文件无法预览。',
  byteLimit: '预览仅显示前 512 KiB。',
  browseUnavailable: '工作区文件浏览不可用。',
  viewRendered: '查看渲染结果',
  viewSource: '查看源文件',
  refreshFile: '刷新文件',
  browseDirectory: '浏览目录',
  mediaFailed: '无法播放此媒体。',
  loadingPreview: '正在加载预览…',
  noMedia: '此文件没有媒体预览。',
  fitWindow: '适应窗口',
  actualSize: '实际大小',
  closePreview: '关闭预览',
  lineLimit: '… 预览仅显示前 5,000 行。',
  invalidLink: '链接编码无效。',
  anchorsUnsupported: '不支持文档内锚点。',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    preview: keyof typeof en;
  }
}
