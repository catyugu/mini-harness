import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import type { ProcessCommand, TerminalCommand } from '@mini-harness/process/api';
import type { Context } from 'mini-harness/cordis';
import type { ShellDialect, ShellInfo } from '../shared/dialects.ts';

/** A resolved interpreter: its executable and the way it starts a command or terminal. */
export interface ShellSelection {
  id: ShellDialect;
  file: string;
  command(source: string, cwd: string, env: NodeJS.ProcessEnv): ProcessCommand;
  terminal(cwd: string, env: NodeJS.ProcessEnv): TerminalCommand;
}

export interface Shells {
  available: ShellDialect[];
  defaultId: ShellDialect;
  select(id?: ShellDialect): ShellSelection;
  info(id: ShellDialect): ShellInfo;
  list(): ShellInfo[];
}

/** A terminal's grant: one approval for this resource, or the conversation's Full access. */
export type TerminalAccess = 'explicit' | 'fullAccess';

export interface ShellApprovals {
  command(
    sessionId: string,
    cwd: string,
    dialect: { id: ShellDialect; file: string },
    source: string,
    signal: AbortSignal,
    caller: Context,
  ): Promise<void>;
  terminal(
    sessionId: string,
    cwd: string,
    interpreter: string,
    signal: AbortSignal,
    caller: Context,
    mode: ConversationPermission,
  ): Promise<TerminalAccess>;
  permission(sessionId: string, name: string, signal: AbortSignal, caller: Context): ConversationPermission;
}

export interface ShellService {
  shells: Shells;
  approvals: ShellApprovals;
  maxOutputBytes: number;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessShell: ShellService;
  }
}
