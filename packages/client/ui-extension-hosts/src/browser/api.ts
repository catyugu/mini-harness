import type { LocalizedText, PluginIcon } from '@mini-harness/plugin-api/descriptor';
import type { ConversationContext } from '@mini-harness/client-conversation/browser/conversation-api';

/** Captured objects, independent of the application's current selection. Plugins may extend this map. */
export interface ContextMenuTargetMap {
  session: { sessionId: string; title: string };
  file: { workspaceId: string; path: string; sessionId?: string; line?: number };
  directory: { workspaceId: string; path: string };
  url: { url: string };
  image: { url: string; name?: string };
  tab: { workspaceId: string; id: string };
  'review-file': { target: ChangesTarget; file: ReviewFile };
}
export type ContextMenuTarget = {
  [K in keyof ContextMenuTargetMap]: { kind: K; value: ContextMenuTargetMap[K] };
}[keyof ContextMenuTargetMap];
export interface ContextMenuIcon {
  key: string;
  fallback?: PluginIcon;
}
export interface MenuAction {
  id: string;
  label: LocalizedText;
  icon?: ContextMenuIcon;
  disabled?: boolean;
  danger?: boolean;
  run(signal: AbortSignal): void | Promise<void>;
}
export interface ContextMenuButtonProps {
  target: ContextMenuTarget;
  label: LocalizedText;
  actions: readonly MenuAction[];
}

/** The provider owns authorization, pending operations and expiry; this surface never retains credentials. */
export interface RemoteConnectionProps {
  title: LocalizedText;
  status: LocalizedText;
  invitation: { url: string; remaining: LocalizedText } | null;
  loginLink: string | null;
  available: boolean;
  pending: boolean;
  pairings: readonly { id: string; code: string; origin: string }[];
  canApprove: boolean;
  notice?: LocalizedText;
  create(signal: AbortSignal): Promise<void>;
  cancel(signal: AbortSignal): Promise<void>;
  reload(signal: AbortSignal): Promise<void>;
  copyLink(signal: AbortSignal): Promise<void>;
  decide(id: string, decision: 'allow' | 'deny', signal: AbortSignal): Promise<void>;
  dismiss(): void;
  close(): void;
}
export interface ConnectorAccountProps {
  account: {
    id: string;
    label: LocalizedText;
    status: LocalizedText;
    state: 'ready' | 'pending' | 'error' | 'off';
  };
  presentation: 'section' | 'status';
  actions: readonly MenuAction[];
}
export type ConnectorsView = { kind: 'list' } | { kind: 'new' } | { kind: 'server'; id: string };
export interface ConnectorsNavigation {
  view: ConnectorsView;
  setView(view: ConnectorsView): void;
}
export interface ConnectorsProps extends ConnectorsNavigation {
  title: LocalizedText;
  entries: readonly { id: string; title: LocalizedText; description: LocalizedText; enabled: boolean }[];
  open(id: string): void;
}

export interface SessionPanelSectionProps {
  presentation: 'docked' | 'overlay';
  dismissOverlay(): void;
}
export interface SessionPanelProps extends SessionPanelSectionProps {
  activities: readonly { id: string; title: LocalizedText; count?: number }[];
  environment: readonly { id: string; label: LocalizedText; value: string }[];
}
export interface PanelFoldProps {
  expanded: boolean;
  label: string;
  name: string;
  onToggle(): void;
}
export interface PanelDetailsProps {
  title?: string;
  lines?: readonly string[];
  status?: { state: 'ready' | 'pending' | 'error' | 'off'; label: string };
  facts?: readonly { kind: 'tokens' | 'duration'; label: string }[];
}

export type PresentedOpenOutcome =
  | { kind: 'opened' | 'revealed' | 'skipped' }
  | { kind: 'failed'; failure: LocalizedText };
export interface FileActionProps {
  /** Opaque provider-owned action address; the view never fetches or grants access to it. */
  actionUrl: string;
  available: boolean;
  pending: boolean;
  onAction(action: 'open' | 'reveal', application?: string): Promise<PresentedOpenOutcome>;
}
export interface DeliverableFileProps extends FileActionProps {
  path: string;
  description?: LocalizedText;
  presentation: 'delivery' | 'review';
}

export interface ChangesTarget {
  sessionId: string;
  source: { kind: 'local' } | { kind: 'change'; url: string };
}
export interface ReviewFile {
  path: string;
  status: LocalizedText;
  beforePath?: string;
  digest?: string;
  /** The provider parses its diff once; a binary file may have no text lines. */
  lines?: readonly { side: 'L' | 'R'; line: number; code: string; change: 'added' | 'removed' | 'context' }[];
}
export interface LineSelection {
  path: string;
  side: 'L' | 'R';
  startLine: number;
  endLine: number;
}
export interface LineAnnotation {
  key: string;
  source: string;
  place: Omit<LineSelection, 'path'> | 'file';
  version: string | number;
  digest?: string;
}
export interface ReviewConversationProps extends ConversationContext {
  headline: string;
  onWorkspaceSelected(workspaceId: string): void | Promise<void>;
}
export interface ChangeRequestProps {
  url: string;
  ref: { provider: string; repository: string; number: number } | null;
  headSha: string | null;
  state: 'open' | 'closed' | 'merged' | null;
}
export interface CommentActionsProps {
  target: ChangesTarget;
  selection: LineSelection;
  empty: boolean;
  busy: boolean;
  /** Undefined accepts the comment; a returned message keeps the draft for correction. */
  send(deliver: (body: string) => Promise<string | undefined>): void;
}
export interface ReviewProps extends ReviewConversationProps {
  source: ChangesTarget['source'];
  files: readonly ReviewFile[];
  annotations: Readonly<Record<string, readonly LineAnnotation[]>>;
  request: ChangeRequestProps | null;
  selection: LineSelection | null;
  onSelect(selection: LineSelection | null): void;
  addToInput(body: string, selection: LineSelection): void | Promise<void>;
}
export interface CordisRunProps {
  /** The calling plugin maps a validated record to these identities; they confer no execution authority. */
  pluginId: string;
  packageId: string;
  pluginRunId: string;
  title: LocalizedText;
  status: LocalizedText;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'contextMenu.icon': { kind: 'keyed'; scope: 'root'; props: { icon: ContextMenuIcon } };
    'contextMenu.content': {
      kind: 'keyed';
      scope: 'root';
      props: { target: ContextMenuTarget; dismiss(): void };
    };
    'settings.remoteConnection.content': { kind: 'single'; scope: 'root'; props: RemoteConnectionProps };
    'settings.remoteConnection.extensions': { kind: 'list'; scope: 'root'; props: RemoteConnectionProps };
    'connectors.actions': { kind: 'list'; scope: 'root'; props: ConnectorsNavigation };
    'connectors.custom': { kind: 'single'; scope: 'root'; props: ConnectorsNavigation };
    'conversation.session.panel.activity.icon': { kind: 'keyed'; scope: 'session' };
    'conversation.session.panel.section': {
      kind: 'list';
      scope: 'session';
      props: SessionPanelSectionProps;
      metadata: { label: LocalizedText };
    };
    'conversation.session.panel.section.actions': { kind: 'keyed'; scope: 'session' };
    'conversation.session.panel.environment.row': {
      kind: 'list';
      scope: 'session';
      props: SessionPanelSectionProps;
    };
    'deliverables.file.actions': { kind: 'list'; scope: 'session'; props: FileActionProps };
    'deliverables.review.file.actions': { kind: 'list'; scope: 'session'; props: FileActionProps };
    'forge.review.conversation': { kind: 'single'; scope: 'session'; props: ReviewConversationProps };
    'forge.changes.toolbar': {
      kind: 'list';
      scope: 'session';
      props: { target: ChangesTarget; form: 'bar' | 'menu'; close(): void };
    };
    'forge.changes.file.menu': {
      kind: 'list';
      scope: 'session';
      props: { target: ChangesTarget; file: ReviewFile; dismiss(): void };
    };
    'forge.diff.line.annotation': {
      kind: 'keyed';
      scope: 'session';
      props: { target: ChangesTarget; path: string; annotation: LineAnnotation };
    };
    'forge.diff.comment.actions': { kind: 'list'; scope: 'session'; props: CommentActionsProps };
    'forge.change-request.card.actions': { kind: 'list'; scope: 'session'; props: ChangeRequestProps };
    'sidechat.conversation': { kind: 'single'; scope: 'session'; props: ConversationContext };
    'sidebar.chat.conversation': { kind: 'single'; scope: 'session'; props: ConversationContext };
    'tool.view.cordis': {
      kind: 'keyed';
      scope: 'session';
      props: Pick<CordisRunProps, 'pluginId' | 'packageId' | 'pluginRunId'>;
    };
  }
  interface SlotFactoryMap {
    'contextMenu.button': { scope: 'root'; props: ContextMenuButtonProps };
    'connector.account': { scope: 'root'; props: ConnectorAccountProps };
    'settings.remoteConnection': { scope: 'root'; props: RemoteConnectionProps };
    'connectors.content': { scope: 'root'; props: ConnectorsProps };
    'conversation.session.panel': { scope: 'session'; props: SessionPanelProps };
    'conversation.session.panel.fold': { scope: 'root'; props: PanelFoldProps };
    'conversation.session.panel.details': { scope: 'root'; props: PanelDetailsProps };
    'deliverables.file': { scope: 'session'; props: DeliverableFileProps };
    'forge.review': { scope: 'session'; props: ReviewProps };
    'sidechat.content': { scope: 'session'; props: ConversationContext };
    'tool.cordis.run': { scope: 'session'; props: CordisRunProps };
  }
}
