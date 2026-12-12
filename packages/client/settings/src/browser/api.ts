import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';

interface SectionOwner {
  close(): void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniSettings: {
      open(sectionId?: string): void;
    };
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotFactoryMap {
    'settings.section.view': {
      scope: 'root';
      props: SectionOwner & { id: string };
      children: { 'settings.section': { kind: 'list'; scope: 'root' } };
    };
  }
  interface SlotMap {
    'settings.section': { kind: 'list'; scope: 'root'; props: SectionOwner; metadata?: { icon: PluginIcon } };
    'settings.general.item': { kind: 'list'; scope: 'root' };
    'settings.plugin': { kind: 'keyed'; scope: 'root' };
  }
}
