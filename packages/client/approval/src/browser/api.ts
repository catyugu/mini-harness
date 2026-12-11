/** A caller owns the request, decision channel and permission scope. */
export interface ApprovalCardInput {
  requestKey: string;
  title: string;
  description?: string;
  warning?: { label: string; title: string; detail: string };
  subject?: { name: string; icon?: string };
  callId?: string;
  allowLabel?: string;
  alwaysLabel?: string;
  canAnswer(): boolean;
  onAllow(): Promise<void>;
  onReject(): Promise<void>;
  onAlways?(): Promise<void>;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.approval.detail': { kind: 'single'; scope: 'session'; props: { callId: string } };
  }
  interface SlotFactoryMap {
    'conversation.approval.card': { scope: 'session'; props: ApprovalCardInput };
  }
}
