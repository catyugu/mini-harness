import type { ComponentType } from 'react';
import type { BrowserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';

export interface SettingsSection {
  id: string;
  title: string;
  icon?: PluginIcon;
  order?: number;
}

export interface SettingsContext {
  readonly signal: AbortSignal;
  readonly configuration: BrowserPluginSettings;
}

export interface SettingsContribution {
  id: string;
  sectionId: string;
  order?: number;
  View: ComponentType<SettingsContext>;
}

export type PluginSettingsView = ComponentType<{ signal: AbortSignal }>;

export interface PluginSettingsContribution {
  View: PluginSettingsView;
  signal: AbortSignal;
  id: number;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'settings/plugin-renderers-changed'(): void;
    'settings/sections-changed'(): void;
  }
  interface Context {
    miniSettings: {
      open(sectionId?: string): void;
      onClose(listener: () => void, signal: AbortSignal): void;
    };
    miniSettingsRegistry: {
      /** Define a section for this lifetime and return its metadata updater. */
      registerSection(section: SettingsSection): (metadata: Omit<SettingsSection, 'id'>) => void;
      register(
        owner: string,
        contribution: SettingsContribution,
        configuration: BrowserPluginSettings,
      ): () => void;
      /** Register the configuration view for the owning browser Entry. */
      registerPlugin(owner: string, View: PluginSettingsView): () => void;
      hasPlugin(owner: string): boolean;
      pluginView(owner: string): PluginSettingsContribution | undefined;
    };
  }
}
