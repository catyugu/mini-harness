import type { Context } from 'mini-harness/cordis';
import { defineTool, type ToolAccess, type ToolContext, type ToolResultInput } from '@mini-harness/tools/api';
import { DomainError } from '@mini-harness/platform/errors';
import { Type, type Static, type TSchema } from 'typebox';
import type {} from '@mini-harness/approval/api';
import type { ApprovalGrant } from '@mini-harness/approval/shared';
import { shellArgument, shellEnvironment, type Shells } from './dialects.ts';
import { manageTerminals } from './terminals.ts';

const response = (value: unknown): ToolResultInput => ({
  state: 'finished',
  content: [{ type: 'text', text: JSON.stringify(value) }],
});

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

export function registerTerminalTools(ctx: Context, shells: Shells, maxOutputBytes: number) {
  const sessions = ctx.harnessSessions;
  const terminals = manageTerminals(ctx, maxOutputBytes);

  const canOpen = (id: string) =>
    Boolean(
      ctx.get('harnessWorkspaces') &&
        sessions.get(id)?.workspaceId &&
        ctx.harnessProfileScopes.context(`session:${id}`).get('harnessProcess')?.startTerminal,
    );

  function register<Schema extends TSchema>({
    visible,
    execute,
    ...definition
  }: {
    name: string;
    description: string;
    access: ToolAccess;
    parameters: Schema;
    visible(id: string): boolean;
    execute(
      args: Static<Schema>,
      context: ToolContext,
      id: string,
    ): ToolResultInput | Promise<ToolResultInput>;
  }) {
    ctx.harnessTools.register({
      name: definition.name,
      visible,
      resolve: (id) =>
        defineTool({
          ...definition,
          async execute(args, invocation) {
            sessions.assertAvailable(id);
            return execute(args, invocation, id);
          },
        }),
    });
  }

  register({
    name: 'terminal_open',
    access: 'normal',
    description: 'Open a persistent interactive terminal in this conversation.',
    parameters: Type.Object({ shell: shellArgument(shells.available) }, { additionalProperties: false }),
    visible: canOpen,
    async execute(args, invocation, id) {
      const cwd = sessions.workspacePath(id);
      if (!cwd) throw new DomainError('unavailable', 'Terminal requires a workspace');
      const dialect = shells.select(args.shell);
      const command = { file: dialect.file, cwd, env: shellEnvironment(), args: dialect.terminal };
      const provider = ctx.harnessProfileScopes.context(`session:${id}`).get('harnessProcess');
      if (!provider?.startTerminal)
        throw new DomainError('unavailable', 'The conversation process provider cannot open terminals');
      const start = provider.startTerminal.bind(provider);
      const open = (grant: ApprovalGrant) => {
        const rejection = invocation.denial();
        if (rejection) return rejection;
        return response({ ...terminals.open(id, dialect.id, command, grant, start), revision: 0 });
      };
      const approvals = ctx.get('harnessApprovals');
      if (!approvals) return open('automatic');
      return approvals.request(
        id,
        {
          key: 'terminal/open',
          title: 'Interactive terminal',
          source: dialect.file + ' · ' + cwd,
          message:
            'Allow interactive programs? A session grant covers pending and future terminals here and in later forks.',
        },
        invocation,
        open,
      );
    },
  });
  register({
    name: 'terminal_send',
    access: 'normal',
    description:
      'Write raw input to a terminal, then observe the screen or exit. Include \\r to press Enter. A timeout does not indicate command completion or failure.',
    parameters: Type.Object(
      { id: terminalId, input: Type.String({ minLength: 1, maxLength: 16000 }), timeoutMs },
      { additionalProperties: false },
    ),
    visible: terminals.has,
    execute: async (args, { signal }, id) =>
      response(await terminals.requireTerminal(id, args.id).send(args.input, args.timeoutMs ?? 250, signal)),
  });
  register({
    name: 'terminal_read',
    access: 'always',
    description:
      'Read the terminal screen as text. Pass the previous revision to wait for newer output; the result replaces the earlier text instead of extending it.',
    parameters: Type.Object({ id: terminalId, revision, timeoutMs }, { additionalProperties: false }),
    visible: terminals.has,
    execute: async (args, { signal }, id) =>
      response(await terminals.requireTerminal(id, args.id).read(args.timeoutMs ?? 0, signal, args.revision)),
  });
  register({
    name: 'terminal_list',
    access: 'always',
    description: 'List the open and exited terminals owned by this conversation.',
    parameters: Type.Object({}, { additionalProperties: false }),
    visible: (id) => canOpen(id) || terminals.has(id),
    execute: (_args, _context, id) => response(terminals.list(id)),
  });
  register({
    name: 'terminal_close',
    access: 'normal',
    description: 'Close a terminal and discard its output.',
    parameters: Type.Object({ id: terminalId }, { additionalProperties: false }),
    visible: terminals.has,
    async execute(args, _context, id) {
      await terminals.close(terminals.requireTerminal(id, args.id));
      return response({ id: args.id, status: 'closed' });
    },
  });
}
