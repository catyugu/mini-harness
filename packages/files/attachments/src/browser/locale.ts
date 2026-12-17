export const en = {
  attachFiles: 'Attach files',
  files: 'Attachments',
  file: 'FILE',
  dropFiles: 'Drop files to upload',
  previewFile: 'Preview {name}',
  loading: 'Loading file',
  loadFileFailed: 'Could not load {name}',
  removeFile: 'Remove {name}',
  cancelFile: 'Cancel upload of {name}',
  retryFile: 'Retry upload of {name}',
  progress: 'Upload progress for {name}',
  queued: 'Queued',
  sending: 'Uploading',
  cancelled: 'Cancelled',
  failed: 'Upload failed',
  removing: 'Removing',
  removeFailed: 'Could not remove; try again',
  cancel: 'Cancel',
  retry: 'Retry',
};
export const zh: typeof en = {
  attachFiles: '添加文件',
  files: '附件',
  file: '文件',
  dropFiles: '拖入文件即可上传',
  previewFile: '预览 {name}',
  loading: '正在加载文件',
  loadFileFailed: '无法加载 {name}',
  removeFile: '移除 {name}',
  cancelFile: '取消上传 {name}',
  retryFile: '重试上传 {name}',
  progress: '{name} 的上传进度',
  queued: '等待上传',
  sending: '正在上传',
  cancelled: '已取消',
  failed: '上传失败',
  removing: '正在移除',
  removeFailed: '未能移除，请重试',
  cancel: '取消',
  retry: '重试',
};

declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    attachments: keyof typeof en;
    'attachment-input': keyof typeof en;
  }
}
