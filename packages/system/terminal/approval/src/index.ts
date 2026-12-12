import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { ToolContext } from '@mini-harness/tools';
import { Type, type Static } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';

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

export interface PendingApproval {
  id: string;
  sessionId: string;
  title: LocalizedText;
  source: string;
  message: string;
  /** Milliseconds the server still intends to wait, measured when the list was produced. */
  remainingMs: number;
}

export const approvalTimeout = { minimum: 1, maximum: 86400000, default: 30000 };

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      defaultMode: Type.Union([Type.Literal('standard'), Type.Literal('automatic')], { default: 'standard' }),
      timeoutMs: Type.Integer(approvalTimeout),
    },
    { additionalProperties: false },
  ),
);

export type ApprovalConfig = Static<typeof ConfigSchema>;
export type ApprovalMode = ApprovalConfig['defaultMode'];
