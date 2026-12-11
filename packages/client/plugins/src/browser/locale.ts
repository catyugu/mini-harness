export const en = {
  installed: 'Installed',
  addPlugin: 'Add plugin',
  plugins: 'Plugins',
  browsePlugins: 'Browse plugins',
  pluginCatalog: 'Plugin catalog',
  introduction: 'Configure built-in capabilities and manage local plugins.',
  optionalPlugins: 'Optional plugins',
  corePlugins: 'Core plugins',
  builtinConfiguration: 'Built-in configuration',
  localPlugins: 'Local plugins',
  allPlugins: 'All plugins',
  empty: 'No plugins available.',
  pluginSettings: '{name} settings',
  browserFailed: 'Browser plugins failed: {plugins}',
  savedServer: 'Saved on the server. {error}',
  failedToStart: 'Configuration saved. Plugin failed to start: {error}',
} as const;
export const zh: Record<keyof typeof en, string> = {
  installed: '已安装',
  addPlugin: '添加插件',
  plugins: '插件',
  browsePlugins: '浏览插件',
  pluginCatalog: '插件目录',
  introduction: '配置内置功能并管理本地插件。',
  optionalPlugins: '可选插件',
  corePlugins: '核心插件',
  builtinConfiguration: '内置配置',
  localPlugins: '本地插件',
  allPlugins: '全部插件',
  empty: '没有可用插件。',
  pluginSettings: '{name} 设置',
  browserFailed: '浏览器插件启动失败：{plugins}',
  savedServer: '已在服务器保存。{error}',
  failedToStart: '配置已保存，插件启动失败：{error}',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    plugins: keyof typeof en;
  }
}
