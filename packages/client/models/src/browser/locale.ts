export const en = {
  chooseConfigured: 'Choose a configured model before sending.',
  imageUnsupported:
    'The selected model does not support image input. Choose an image-capable model and retry.',
  chooseModel: 'Choose model',
  searchModels: 'Search models',
  configuredModels: 'Configured models',
  modelLabel: 'Model: {name}',
  textImages: 'Text and images',
  textOnly: 'Text only',
  noMatches: 'No matching models.',
  configureProvider: 'Configure a provider in Settings to use a model.',
  thinking: 'Thinking level',
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  modelCommand: 'Choose a configured model',
  pickerUnavailable: 'Model picker is unavailable.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  chooseConfigured: '发送前请选择已配置的模型。',
  imageUnsupported: '所选模型不支持图像输入。请选择支持图像的模型后重试。',
  chooseModel: '选择模型',
  searchModels: '搜索模型',
  configuredModels: '已配置的模型',
  modelLabel: '模型：{name}',
  textImages: '文本和图像',
  textOnly: '仅文本',
  noMatches: '没有匹配的模型。',
  configureProvider: '请在设置中配置提供商以使用模型。',
  thinking: '思考强度',
  off: '关闭',
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '很高',
  max: '最高',
  modelCommand: '选择已配置的模型',
  pickerUnavailable: '模型选择器不可用。',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    models: keyof typeof en;
  }
}
