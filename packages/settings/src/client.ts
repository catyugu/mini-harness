export const pluginSettings = 'settings.plugin';
export const settingsSection = 'settings.section';

import type { SlotOwnerProps } from '@mini-harness/ui-slots';
import type { PluginIcon } from '@mini-harness/plugin-icon';

declare module '@mini-harness/cordis' {
  interface Context {
    miniSettings: {
      open(sectionId?: string): void;
    };
  }
}

declare module '@mini-harness/ui-slots' {
  interface SlotFactoryMap {
    'settings.section.view': {
      scope: 'root';
      props: SlotOwnerProps<'settings.section'> & { id: string };
      children: { 'settings.section': { kind: 'list'; scope: 'root' } };
    };
  }
  interface SlotMap {
    'settings.section': {
      kind: 'list';
      scope: 'root';
      props: { close(): void };
      metadata?: { icon: PluginIcon };
    };
    'settings.general.item': { kind: 'list'; scope: 'root' };
    'settings.plugin': { kind: 'keyed'; scope: 'root' };
  }
}
