import type { PluginIcon, LocalizedText } from '@mini-harness/plugin-api/descriptor';
export interface SettingsSectionMetadata {
  title: LocalizedText;
  icon?: PluginIcon;
}
export interface SettingsSectionProps {
  close(): void;
}
export interface SettingsOpenProps {
  openSettings(sectionId?: string): void;
}
export interface SettingsOnboardingProps {
  stepId: string;
  explicit?: boolean;
  complete(): void;
  openSection(id: string): void;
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
    'settings.launcher': {
      kind: 'single';
      scope: 'root';
      props: SettingsOpenProps & { wide: boolean; settingsOpen: boolean; openOnboarding(id: string): void };
    };
    'settings.launcher.notifications': {
      kind: 'single';
      scope: 'root';
      props: SettingsOpenProps & { active: boolean };
    };
    'settings.notice': { kind: 'single'; scope: 'root'; props: SettingsOpenProps };
    'settings.trigger': { kind: 'single'; scope: 'root'; props: { wide: boolean } };
    'settings.header': { kind: 'single'; scope: 'root' };
    'settings.action': { kind: 'list'; scope: 'root' };
    'settings.close': { kind: 'single'; scope: 'root' };
    'settings.section': {
      kind: 'list';
      scope: 'root';
      props: SettingsSectionProps;
      metadata: SettingsSectionMetadata;
    };
    'settings.section.icon': { kind: 'list'; scope: 'root'; props: { size: number; active: boolean } };
    'settings.onboarding': { kind: 'list'; scope: 'root'; props: SettingsOnboardingProps };
    'settings.general.group': { kind: 'list'; scope: 'root'; metadata: { title: LocalizedText } };
    'settings.general.item': { kind: 'list'; scope: 'root' };
    'settings.general.group.display.item': { kind: 'list'; scope: 'root' };
    'settings.general.group.interaction.item': { kind: 'list'; scope: 'root' };
    'settings.general.group.notifications.item': { kind: 'list'; scope: 'root' };
    'settings.general.group.data.item': { kind: 'list'; scope: 'root' };
    'settings.general.group.updates.item': { kind: 'list'; scope: 'root' };
  }
  interface SlotFactoryMap {
    'settings.section.view': { scope: 'root'; props: SettingsSectionProps & { id: string } };
  }
}
