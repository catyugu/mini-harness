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
  /** Keep a control synchronized and return its inline error status. */
  bind<T>(
    control: HTMLInputElement | HTMLSelectElement,
    key: string,
    binding: {
      read(value: T): void;
      write(): T;
    },
  ): HTMLElement;
}

export interface SettingsContribution {
  id: string;
  sectionId: string;
  order?: number;
  render(context: SettingsContext): HTMLElement;
}

export type PluginSettingsRenderer = (signal: AbortSignal) => HTMLElement;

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
      registerSection(
        section: SettingsSection,
        signal: AbortSignal,
      ): (metadata: Omit<SettingsSection, 'id'>) => void;
      register(
        owner: string,
        contribution: SettingsContribution,
        configuration: BrowserPluginSettings,
      ): () => void;
      /** Register the configuration view for the owning browser Entry. */
      registerPlugin(owner: string, render: PluginSettingsRenderer): () => void;
      hasPlugin(owner: string): boolean;
      mountPlugin(pluginId: string, container: HTMLElement, signal: AbortSignal): void;
    };
  }
}
