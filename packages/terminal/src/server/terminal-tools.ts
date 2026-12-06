import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import type { Context } from 'mini-harness/cordis';
import { defineTool, type ToolResult } from '@mini-harness/tools/api';
import { DomainError } from '@mini-harness/platform/errors';
import { Type, type Static, type TSchema } from 'typebox';
import { ApprovalDenied, type ShellApprovals } from './approval.ts';
import { shellArgument, shellEnvironment, type Shells } from './dialects.ts';
import { manageTerminals } from './terminals.ts';

const terminalId = Type.String({ format: 'uuid' });
const revision = Type.Optional(
  Type.Integer({
    minimum: 0,
    description: 'The revision returned by the previous read. Omit to read the screen immediately.',
  }),
);
const timeoutMs = Type.Optional(
  Type.Integer({
    minimum: 0,
    maximum: 10000,
    description: 'Maximum time to wait for new output in milliseconds.',
  }),
);

export function registerTerminalTools(
  ctx: Context,
  shells: Shells,
  approvals: ShellApprovals,
  maxOutputBytes: number,
) {
  const sessions = ctx.harnessSessions;
  const terminals = manageTerminals(ctx, approvals, maxOutputBytes);

  const canOpen = (id: string) =>
    Boolean(
      sessions.get(id)?.workspaceId &&
        shells.available.length &&
        terminals.standing(id).get('harnessProcess')?.startTerminal,
    );
  /** Terminal tools other than open and list need a resource this conversation owns. */
  const ownsTerminals = (id: string) => terminals.has(id);

  function register<Schema extends TSchema>(
    name: string,
    description: string,
    parameters: Schema,
    execute: (
      args: Static<Schema>,
      invocation: {
        id: string;
        signal: AbortSignal;
        mode: ConversationPermission;
      },
    ) => unknown,
    visible: (id: string) => boolean,
  ) {
    ctx.effect(() =>
      ctx.harnessTools.register({
        name,
        visible,
        resolve: (id, caller = ctx) =>
          defineTool({
            name,
            description,
            parameters,
            async execute(args, { signal }): Promise<ToolResult> {
              try {
                const mode = approvals.permission(id, name, signal, caller);
                const result = await execute(args, { id, signal, mode });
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
    async (args, { id, signal, mode }) => {
      const cwd = sessions.workspacePath(id);
      if (!cwd) throw new DomainError('unavailable', 'Terminal requires a workspace');
      const dialect = shells.select(args.shell);
      const access = await approvals.terminal(id, cwd, dialect.file, signal, mode);
      return {
        ...terminals.open(id, dialect.id, dialect.terminal(cwd, shellEnvironment()), access, signal),
        revision: 0,
      };
    },
    canOpen,
  );

  register(
    'terminal_send',
    'Write raw input to a terminal, then observe the screen or exit. Include \\r to press Enter. A timeout does not indicate command completion or failure.',
    Type.Object(
      {
        id: terminalId,
        input: Type.String({ minLength: 1, maxLength: 16000 }),
        revision,
        timeoutMs,
      },
      { additionalProperties: false },
    ),
    async (args, { id, signal }) =>
      terminals.requireTerminal(id, args.id).send(args.input, args.revision, args.timeoutMs ?? 250, signal),
    ownsTerminals,
  );

  register(
    'terminal_read',
    'Read the terminal screen as text. Pass the previous revision to wait for newer output; the result replaces the earlier text instead of extending it.',
    Type.Object({ id: terminalId, revision, timeoutMs }, { additionalProperties: false }),
    async (args, { id, signal }) => {
      const terminal = terminals.requireTerminal(id, args.id);
      // Without a revision the caller asks for the screen as it is now.
      const revision = args.revision ?? terminal.revision;
      return terminal.read(revision, args.revision === undefined ? 0 : (args.timeoutMs ?? 0), signal);
    },
    ownsTerminals,
  );

  register(
    'terminal_list',
    'List the open and exited terminals owned by this conversation.',
    Type.Object({}, { additionalProperties: false }),
    (_args, { id }) => terminals.list(id),
    (id) => canOpen(id) || ownsTerminals(id),
  );
  register(
    'terminal_close',
    'Close a terminal and discard its output.',
    Type.Object({ id: terminalId }, { additionalProperties: false }),
    async (args, { id }) => {
      await terminals.close(terminals.requireTerminal(id, args.id));
      return { id: args.id, status: 'closed' };
    },
    ownsTerminals,
  );
}
