export const en = {
  plugins: 'Plugins',
  browsePlugins: 'Browse plugins',
  pluginCatalog: 'Plugin catalog',
  introduction:
    'Configure built-in plugins and manage local plugins. Find the full built-in inventory in Settings.',
  builtinPlugins: 'Built-in plugins',
  otherBuiltins: 'Other built-in plugins',
  builtinGuidance:
    'Manage enablement in Profile configuration. Plugin-specific settings are available in the Plugins page.',
  ready: 'Active',
  inactive: 'Inactive',
  disabled: 'Disabled',
  failed: 'Failed',
  declared: 'Declared',
  localPlugins: 'Local plugins',
  allPlugins: 'All plugins',
  empty: 'No plugins to display.',
  pluginSettings: '{name} settings',
  browserFailed: 'Browser plugins failed: {plugins}',
  savedServer: 'Saved on the server. {error}',
  failedToStart: 'Configuration saved. Plugin failed to start: {error}',
} as const;
export const zh: Record<keyof typeof en, string> = {
  plugins: '插件',
  browsePlugins: '浏览插件',
  pluginCatalog: '插件目录',
  introduction: '配置内置插件并管理本地插件。完整的内置插件列表位于设置中。',
  builtinPlugins: '内置插件',
  otherBuiltins: '其他内置插件',
  builtinGuidance: '通过 Profile 配置管理启用状态。各插件的专属设置位于插件页面。',
  ready: '已激活',
  inactive: '未激活',
  disabled: '已禁用',
  failed: '失败',
  declared: '已声明',
  localPlugins: '本地插件',
  allPlugins: '全部插件',
  empty: '暂无可展示的插件。',
  pluginSettings: '{name} 设置',
  browserFailed: '浏览器插件启动失败：{plugins}',
  savedServer: '已在服务器保存。{error}',
  failedToStart: '配置已保存，插件启动失败：{error}',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    plugins: keyof typeof en;
  }
}
