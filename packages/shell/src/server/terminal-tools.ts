import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import type { Context } from 'mini-harness/cordis';
import { defineTool, type ToolResult } from '@mini-harness/tools/api';
import { DomainError } from '@mini-harness/platform/errors';
import { Type, type Static, type TSchema } from 'typebox';
import { ApprovalDenied } from './approval.ts';
import { shellArgument, shellEnvironment } from './dialects.ts';
import { manageTerminals } from './terminals.ts';

const terminalId = Type.String({ format: 'uuid' });
const cursor = Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const timeoutMs = Type.Optional(
  Type.Integer({
    minimum: 0,
    maximum: 10000,
    description: 'Maximum time to wait for new output in milliseconds.',
  }),
);

export function registerTerminalTools(ctx: Context) {
  ctx.harnessProcess.checkTerminal();
  const { shells, approvals } = ctx.harnessShell;
  const sessions = ctx.harnessSessions;
  const terminals = manageTerminals(ctx);

  function register<Schema extends TSchema>(
    name: string,
    description: string,
    parameters: Schema,
    execute: (
      args: Static<Schema>,
      invocation: {
        id: string;
        caller: Context;
        signal: AbortSignal;
        mode: ConversationPermission;
      },
    ) => unknown,
  ) {
    ctx.effect(() =>
      ctx.harnessTools.register({
        name,
        visible: (id) => {
          if (!sessions.get(id)?.workspaceId || !shells.available.length) return false;
          try {
            const provider = terminals.standing(id).get('harnessProcess');
            if (!provider) return false;
            provider.checkTerminal();
            return true;
          } catch {
            // Scoped process providers can decline terminal support.
            return false;
          }
        },
        resolve: (id, caller = ctx) =>
          defineTool({
            name,
            description,
            parameters,
            async execute(args, { signal }): Promise<ToolResult> {
              try {
                const mode = approvals.permission(id, name, signal, caller);
                const result = await execute(args, { id, caller, signal, mode });
                return { state: 'finished', content: [{ type: 'text', text: JSON.stringify(result) }] };
              } catch (error) {
                if (!(error instanceof ApprovalDenied)) throw error;
                return { state: 'denied', content: [{ type: 'text', text: error.message }] };
              }
            },
          }),
      }),
    );
  }

  register(
    'terminal_open',
    'Open a persistent interactive terminal in this conversation. Available interpreters: ' +
      shells.available.join(', ') +
      '.',
    Type.Object({ shell: shellArgument(shells.available) }, { additionalProperties: false }),
    async (args, { id, caller, signal }) => {
      const cwd = sessions.workspacePath(id);
      if (!cwd) throw new DomainError('unavailable', 'Terminal requires a workspace');
      const dialect = shells.select(args.shell);
      const access = await approvals.terminal(id, cwd, dialect.file, signal, caller);
      return {
        ...terminals.open(id, dialect.id, dialect.terminal(cwd, shellEnvironment()), access, signal),
        cursor: 0,
      };
    },
  );

  register(
    'terminal_send',
    'Write raw input to a terminal, then observe new output or exit. Include \\r to press Enter. A timeout does not indicate command completion or failure.',
    Type.Object(
      {
        id: terminalId,
        input: Type.String({ minLength: 1, maxLength: 16000 }),
        cursor,
        timeoutMs,
      },
      { additionalProperties: false },
    ),
    async (args, { id, mode, signal }) => {
      const terminal = terminals.requireTerminal(id, args.id, mode);
      try {
        return await terminal.send(args.input, args.cursor, args.timeoutMs ?? 250, signal);
      } finally {
        terminals.invalidate(id);
      }
    },
  );

  register(
    'terminal_read',
    'Read terminal output from a UTF-8 byte cursor (default 0). Reuse the returned cursor for the next read. A stale cursor returns the retained tail.',
    Type.Object({ id: terminalId, cursor, timeoutMs }, { additionalProperties: false }),
    (args, { id, mode, signal }) =>
      terminals.requireTerminal(id, args.id, mode).read(args.cursor ?? 0, args.timeoutMs ?? 0, signal),
  );

  const byId = Type.Object({ id: terminalId }, { additionalProperties: false });
  register(
    'terminal_interrupt',
    'Send Ctrl+C to the terminal foreground program.',
    byId,
    (args, { id, mode }) => {
      terminals.requireTerminal(id, args.id, mode).interrupt();
      terminals.invalidate(id);
      return { id: args.id, status: 'interruptSent' };
    },
  );
  register(
    'terminal_list',
    'List the open and exited terminals owned by this conversation.',
    Type.Object({}, { additionalProperties: false }),
    (_args, { id }) => terminals.list(id),
  );
  register('terminal_close', 'Close a terminal and discard its output.', byId, async (args, { id, mode }) => {
    await terminals.close(terminals.requireTerminal(id, args.id, mode));
    return { id: args.id, status: 'closed' };
  });
}
