export const en = {
  chooseModel: 'Choose model',
  back: 'Back',
  searchModels: 'Search models',
  configuredModels: 'Configured models',
  modelLabel: 'Model: {name}',
  textImages: 'Text and images',
  textOnly: 'Text only',
  noMatches: 'No matching models.',
  configureProvider: 'Configure a provider in Settings to use a model.',
  thinking: 'Thinking level',
  pickerUnavailable: 'Model picker is unavailable.',
} as const;
export const zh: Record<keyof typeof en, string> = {
  chooseModel: '选择模型',
  back: '返回',
  searchModels: '搜索模型',
  configuredModels: '已配置的模型',
  modelLabel: '模型：{name}',
  textImages: '文本和图像',
  textOnly: '仅文本',
  noMatches: '没有匹配的模型。',
  configureProvider: '请在设置中配置提供商以使用模型。',
  thinking: '思考强度',
  pickerUnavailable: '模型选择器不可用。',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    models: keyof typeof en;
  }
}
