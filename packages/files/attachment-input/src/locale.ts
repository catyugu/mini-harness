import { cardLabels } from '@mini-harness/attachment-card/frontend/browser';
export const en = {
  ...cardLabels.en,
  attachFiles: 'Attach files',
  dropFiles: 'Drop files to upload',
  removeFile: 'Remove {name}',
  cancelFile: 'Cancel upload of {name}',
  retryFile: 'Retry upload of {name}',
  progress: 'Upload progress for {name}',
  queued: 'Queued',
  sending: 'Uploading',
  failed: 'Upload failed',
  removing: 'Removing',
  removeFailed: 'Could not remove; try again',
};
export const zh = {
  ...cardLabels.zh,
  attachFiles: '添加文件',
  dropFiles: '拖入文件即可上传',
  removeFile: '移除 {name}',
  cancelFile: '取消上传 {name}',
  retryFile: '重试上传 {name}',
  progress: '{name} 的上传进度',
  queued: '等待上传',
  sending: '正在上传',
  failed: '上传失败',
  removing: '正在移除',
  removeFailed: '未能移除，请重试',
};

declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'attachment-input': keyof typeof en;
  }
}
