import type { LocalizedText } from '@mini-harness/platform/presentation';
import type { ToolContext } from '@mini-harness/tools';
import { Type, type Static } from 'typebox';
import { defineRemoteService, endpoint, type OutputOf, type Remote } from '@mini-harness/transport/endpoint';
import { publicConfigSchema } from '@mini-harness/platform/config';

export interface ApprovalRequest {
  /** Provider-owned key identifying equivalent operations. */
  key: string;
  title: LocalizedText;
  source: string;
  message: string;
}

export interface ApprovalService {
  getMode(sessionId: string): ApprovalMode;
  setMode(sessionId: string, mode: ApprovalMode): void;
  /** Start an admitted operation synchronously when its approval is granted. */
  request<T>(
    sessionId: string,
    request: ApprovalRequest,
    context: Pick<ToolContext, 'signal' | 'assertAllowed'>,
    execute: (grant: ApprovalGrant) => T,
  ): Promise<T>;
  list(): PendingApproval[];
  decide(id: string, choice: unknown): void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.approval': Remote.Client<typeof approvalRemote>;
    harnessApprovals: ApprovalService;
  }
  interface Events {
    'approval/changed'(sessionId: string): void;
    'approval/mode-changed'(sessionId: string, mode: ApprovalMode): void;
  }
}

export const approvalChoices = ['deny', 'session', 'once'] as const;
export type ApprovalChoice = (typeof approvalChoices)[number];

export type ApprovalGrant = 'explicit' | 'automatic';

export const approvalTimeout = { minimum: 1, maximum: 86400000, default: 30000 };

export const ApprovalModeSchema = Type.Enum(['standard', 'automatic']);

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      defaultMode: { ...ApprovalModeSchema, default: 'standard' },
      timeoutMs: Type.Integer(approvalTimeout),
    },
    { additionalProperties: false },
  ),
);

export type ApprovalConfig = Static<typeof ConfigSchema>;
export type ApprovalMode = ApprovalConfig['defaultMode'];

export const approvalRemote = defineRemoteService('remote.approval', {
  list: endpoint({
    method: 'GET',
    path: '/api/approvals',
    input: Type.Object({}),
    output: Type.Array(
      Type.Object({
        id: Type.String(),
        sessionId: Type.String(),
        title: Type.Union([
          Type.String(),
          Type.Object({ en: Type.String(), zh: Type.Optional(Type.String()) }),
        ]),
        source: Type.String(),
        message: Type.String(),
        // Milliseconds the server still intends to wait, measured when the list was produced.
        remainingMs: Type.Integer({ minimum: 0 }),
      }),
    ),
  }),
  decide: endpoint({
    method: 'POST',
    path: '/api/approvals',
    input: Type.Object({ id: Type.String(), choice: Type.Enum(approvalChoices) }),
    output: Type.Object({ ok: Type.Literal(true) }),
  }),
  readMode: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/approval-mode',
    input: Type.Object({ id: Type.String() }),
    output: ApprovalModeSchema,
  }),
  writeMode: endpoint({
    method: 'PATCH',
    path: '/api/sessions/:id/approval-mode',
    input: Type.Object({ id: Type.String(), mode: ApprovalModeSchema }),
    output: ApprovalModeSchema,
  }),
});

export type PendingApproval = OutputOf<typeof approvalRemote.endpoints.list>[number];
