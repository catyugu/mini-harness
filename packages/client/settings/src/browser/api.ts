import type { PluginIcon, LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotOutlet } from '@mini-harness/ui-slots/browser/api';

export interface SettingsSection {
  id: string;
  title: LocalizedText;
  icon?: PluginIcon;
  order?: number;
}
export interface SettingsGroup {
  readonly section: SettingsSection;
  readonly outlet: SlotOutlet;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSettings: {
      readonly sections: Observable<readonly SettingsGroup[]>;
      readonly plugins: SlotOutlet;
      open(sectionId?: string): void;
      registerSection(section: SettingsSection): void;
    };
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    [section: `settings.section.${string}`]: { kind: 'list' };
    'settings.plugin': { kind: 'keyed' };
  }
}
