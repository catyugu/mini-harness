import type { LocaleDictOf } from '@catyugu/mini-harness/client-locale/client';

export const en = {
  title: 'Example panel',
  previewTitle: 'Example preview',
  ready: 'Example panel is ready.',
  preview: 'Preview',
  dialog: 'This dialog belongs to the example panel.',
  enabled: 'The host has enabled the replacement composer.',
  optional: 'The example panel can also replace the conversation text editor.',
  useMessage: 'Use message in draft',
  message: 'Replacement message',
};
export const zh = {
  title: '示例面板',
  previewTitle: '示例预览',
  ready: '示例面板已就绪。',
  preview: '预览',
  dialog: '此对话框由示例面板提供。',
  enabled: 'Host 已启用替代输入框。',
  optional: '示例面板也可以替换会话的文本编辑器。',
  useMessage: '将消息放入草稿',
  message: '替代消息输入框',
} satisfies LocaleDictOf<'example-panel'>;

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-panel': keyof typeof en;
  }
}
