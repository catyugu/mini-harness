import type { PluginIcon, LocalizedText } from '@mini-harness/plugin-api/descriptor';

export interface SettingsSection {
  title: LocalizedText;
  icon?: PluginIcon;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSettings: {
      open(sectionId?: string): void;
    };
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'settings.section': { kind: 'keyed'; metadata: SettingsSection };
    'settings.general.item': { kind: 'list' };
    'settings.plugin': { kind: 'keyed' };
  }
}
