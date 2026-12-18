export const pluginSettings = 'settings.plugin';
export const settingsSection = 'settings.section';

import type { IconSource } from '@mini-harness/ui-primitives';

type SectionControls = { close(): void };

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
      props: SectionControls & { id: string };
      children: { 'settings.section': { kind: 'list'; scope: 'root' } };
    };
  }
  interface SlotMap {
    'settings.section': {
      kind: 'list';
      scope: 'root';
      props: SectionControls;
      metadata?: { icon: IconSource };
    };
    'settings.general.item': { kind: 'list'; scope: 'root' };
    'settings.plugin': { kind: 'keyed'; scope: 'root' };
  }
}
