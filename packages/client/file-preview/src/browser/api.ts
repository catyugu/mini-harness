import type { RefCallback } from 'react';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import type { PreviewContent } from '@mini-harness/file-preview/content';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { RightTabViewProps } from '@mini-harness/ui-layout/browser/api';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';

export type DocumentTab = Omit<RightTabViewProps<PreviewResource>, keyof SlotViewProps>;
export type DocumentContent =
  | Exclude<PreviewContent, { kind: 'bytes' }>
  | {
      readonly kind: 'bytes';
      readonly data: Uint8Array<ArrayBuffer>;
      readonly mimeType: string;
    };
export interface DocumentRevision {
  readonly id: number;
  /** Ends on source reload, navigation replacement or view disposal, independently of the tab record. */
  readonly signal: AbortSignal;
}
export interface DocumentSource {
  readonly resource: PreviewResource;
  readonly resourceAddress: string;
  readonly revision: DocumentRevision;
  readOriginal(signal: AbortSignal, resource?: PreviewResource): Promise<Uint8Array<ArrayBuffer>>;
}
/** Filename matching selects a live contribution key, never a filename extension as its identity. */
export interface DocumentRenderer {
  readonly extensions: readonly string[];
  readonly title: LocalizedText;
}
/** A renderer observes one immutable preview revision and the actual enclosing record, when there is one. */
export interface DocumentBodyOwner extends DocumentSource {
  readonly content: DocumentContent;
  readonly rendererId: string | undefined;
  readonly tab: DocumentTab | undefined;
  readonly active: boolean;
  readonly wrap: boolean;
  readonly scrollportRef: RefCallback<HTMLElement>;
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
  readonly tab?: DocumentTab;
  readonly pane?: string;
}
export interface DocumentPathOwner {
  readonly resource: Extract<PreviewResource, { kind: 'workspace' }>;
  /** Absolute host path exists only for a registered workspace resource. */
  readonly absolutePath: string;
  readonly workspaceId: string;
  readonly tab: DocumentTab | undefined;
  readonly revision: DocumentRevision;
  readonly rendererId: string | undefined;
}
export interface OfficePdfContent {
  readonly data: Uint8Array<ArrayBuffer>;
  readonly mimeType: 'application/pdf';
}
export interface OfficePdfOwner extends Omit<DocumentBodyOwner, 'content'> {
  readonly content: OfficePdfContent & { readonly kind: 'bytes' };
}

declare module 'mini-harness/cordis' {
  interface Context {
    /** Optional conversion capability. The caller's signal owns the returned artifact's resource lifetime. */
    miniOfficeConversion: { convert(source: DocumentSource, signal: AbortSignal): Promise<OfficePdfContent> };
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotFactoryMap {
    'sidebar.document.preview': { scope: 'session-maybe'; props: DocumentPreviewInput };
  }
  interface SlotMap {
    'sidebar.right.tab.document': {
      kind: 'keyed';
      scope: 'session-maybe';
      props: DocumentBodyOwner;
      metadata: DocumentRenderer;
    };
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
      props: OfficePdfOwner;
    };
  }
}
