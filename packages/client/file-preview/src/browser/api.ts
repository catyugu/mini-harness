import type { RefCallback } from 'react';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import type { PreviewContent } from '@mini-harness/file-preview/content';

/** A renderer observes one immutable preview revision; original reads retain the caller's cancellation. */
export interface DocumentBodyOwner {
  readonly resource: PreviewResource;
  readonly resourceAddress: string;
  readonly content: PreviewContent;
  readonly active: boolean;
  readonly wrap: boolean;
  readonly scrollportRef: RefCallback<HTMLElement>;
  read(signal: AbortSignal, resource?: PreviewResource): Promise<Uint8Array<ArrayBuffer>>;
  reload(): Promise<void>;
  addResource(resource: PreviewResource): void;
  setResources(resources: readonly PreviewResource[]): void;
}
export interface OfficeNativeOwner extends DocumentBodyOwner {
  /** Late failures from another content revision or a closed occurrence are ignored. */
  onNativeUnavailable(): void;
}
export interface DocumentPreviewInput {
  readonly resource: PreviewResource;
  readonly active: boolean;
  readonly workspaceId?: string;
  readonly pane?: string;
}
export interface DocumentPathOwner {
  readonly resource: Extract<PreviewResource, { kind: 'workspace' }>;
  /** Absolute host path exists only for a registered workspace resource. */
  readonly absolutePath: string;
  readonly workspaceId: string;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotFactoryMap {
    'sidebar.document.preview': { scope: 'session-maybe'; props: DocumentPreviewInput };
  }
  interface SlotMap {
    'sidebar.right.tab.document': { kind: 'keyed'; scope: 'session-maybe'; props: DocumentBodyOwner };
    'sidebar.right.tab.document.actions': { kind: 'list'; scope: 'session-maybe'; props: DocumentPathOwner };
    'sidebar.right.tab.document.unpreviewable': {
      kind: 'list';
      scope: 'session-maybe';
      props: DocumentPathOwner;
    };
    'sidebar.right.tab.document.action': { kind: 'keyed'; scope: 'session-maybe'; props: DocumentBodyOwner };
    'sidebar.right.tab.document.office.native.action': {
      kind: 'single';
      scope: 'session-maybe';
      props: DocumentBodyOwner;
    };
    'sidebar.right.tab.document.office.native': {
      kind: 'single';
      scope: 'session-maybe';
      props: OfficeNativeOwner;
    };
    'sidebar.right.tab.document.office.spreadsheet': {
      kind: 'keyed';
      scope: 'session-maybe';
      props: DocumentBodyOwner;
    };
    'sidebar.right.tab.document.office.pdf': {
      kind: 'keyed';
      scope: 'session-maybe';
      props: DocumentBodyOwner;
    };
  }
}
