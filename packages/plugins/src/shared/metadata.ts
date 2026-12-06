import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';

export interface PluginMetadata extends Pick<PluginInfo, 'title' | 'description' | 'icon' | 'configSchema'> {
  id: string;
  external: boolean;
  module?: string;
  error?: string;
  state: 'disabled' | 'inactive' | 'ready' | 'failed';
}
