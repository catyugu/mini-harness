import type { PluginMetadata } from '@mini-harness/plugins/metadata';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';

export interface PluginBundle {
  id: string;
  entries: readonly PluginMetadata[];
}
export type PluginSubject =
  | { kind: 'row'; plugin: PluginMetadata }
  | { kind: 'bundle'; bundle: PluginBundle }
  | { kind: 'item'; id: string };
export interface PluginConfigProps {
  view: 'summary' | 'page';
}
export interface PluginDetailProps {
  subject: PluginSubject;
}
export interface PluginInstallTarget {
  spec: string;
  title: LocalizedText;
  version: string;
  registry?: string;
}
export interface PluginUpdateTarget {
  packageName: string;
  version: string;
  spec: string;
}
export interface PluginOperationProgress {
  message: LocalizedText;
}
/** Optional real installation authority. The page owns confirmation and progress presentation. */
export interface PluginOperations {
  install?(target: PluginInstallTarget, signal: AbortSignal): AsyncIterable<PluginOperationProgress>;
  update?(target: PluginUpdateTarget, signal: AbortSignal): AsyncIterable<PluginOperationProgress>;
}
export interface PluginTabProps {
  page: string | undefined;
  openPage(id: string): void;
  closePage(): void;
  openPlugin(id: string): void;
  openPackage(packageName: string): void;
  refresh(): Promise<void>;
  busy: boolean;
  install?: (target: PluginInstallTarget) => void;
  update?: (target: PluginUpdateTarget) => void;
}
declare module 'mini-harness/cordis' {
  interface Context {
    miniPluginOperations: PluginOperations;
  }
}
declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'plugins.add.actions': { kind: 'list'; scope: 'root'; props: { dismiss(): void } };
    'plugins.tab': { kind: 'list'; scope: 'root'; props: PluginTabProps; metadata: { title: LocalizedText } };
    'plugins.item': {
      kind: 'list';
      scope: 'root';
      props: PluginConfigProps;
      metadata: { title: LocalizedText; description?: LocalizedText };
    };
    'plugins.bundle.activation': {
      kind: 'keyed';
      scope: 'root';
      props: { bundle: PluginBundle; dismiss(): void; openDetails(): void };
    };
    'plugins.bundle.config': {
      kind: 'keyed';
      scope: 'root';
      props: PluginConfigProps & { bundle: PluginBundle };
    };
    'plugins.row.config': { kind: 'keyed'; scope: 'root'; props: PluginConfigProps };
    'plugins.detail.actions': { kind: 'list'; scope: 'root'; props: PluginDetailProps };
    'plugins.detail.badge': { kind: 'list'; scope: 'root'; props: PluginDetailProps };
    'plugins.detail.section': { kind: 'list'; scope: 'root'; props: PluginDetailProps };
  }
}
