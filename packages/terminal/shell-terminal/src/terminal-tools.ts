import type { Context } from '@mini-harness/cordis';
import { defineTool, type ToolAccess, type ToolContext } from '@mini-harness/tools';
import { DomainError } from '@mini-harness/operation-error';
import { Type, type Static, type TSchema } from 'typebox';
import type { ApprovalService } from '@mini-harness/approval';
import type { TerminalAccess } from './terminal.ts';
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
  current: () => { shells: Shells; maxOutputBytes: number },
) {
  const sessions = ctx.harnessSessions;
  const terminals = manageTerminals(ctx);

  const canOpen = (_id: string, caller: Context) =>
    current().shells.available.length > 0 && Boolean(caller.get('harnessProcess')?.startTerminal);

  const canManage = (id: string, caller: Context) => canOpen(id, caller) || terminals.has(id);

  function register<Schema extends TSchema>(definition: {
    name: string;
    description: string;
    access: ToolAccess;
    parameters: Schema;
    visible(id: string, caller: Context): boolean;
    execute(args: Static<Schema>, context: ToolContext, id: string, caller: Context): unknown;
  }) {
    ctx.harnessTools.register({
      name: definition.name,
      visible: definition.visible,
      resolve: (id, caller) =>
        defineTool({
          name: definition.name,
          description: definition.description,
          access: definition.access,
          parameters: definition.parameters,
          async execute(args, invocation) {
            sessions.assertAvailable(id);
            const result = await definition.execute(args, invocation, id, caller);
            return { state: 'finished', content: [{ type: 'text', text: JSON.stringify(result) }] };
          },
        }),
    });
  }

  register({
    name: 'terminal_open',
    access: 'normal',
    description: 'Open a persistent interactive terminal in this conversation.',
    get parameters() {
      return Type.Object(
        { shell: shellArgument(current().shells.available) },
        { additionalProperties: false },
      );
    },
    visible: canOpen,
    async execute(args, invocation, id, caller) {
      const cwd = sessions.workingDirectory(id);
      const { shells, maxOutputBytes } = current();
      const dialect = shells.select(args.shell);
      const command = { file: dialect.file, cwd, env: shellEnvironment(), args: dialect.terminal };
      const provider = caller.get('harnessProcess');
      if (!provider?.startTerminal)
        throw new DomainError('unavailable', 'The conversation process provider cannot open terminals');
      const start = provider.startTerminal.bind(provider);
      const open = (grant: TerminalAccess) => {
        invocation.assertAllowed();
        return { ...terminals.open(id, dialect.id, command, grant, start, maxOutputBytes), revision: 0 };
      };
      const approvals: ApprovalService | undefined = caller.get('harnessApprovals');
      const policy = caller.get('harnessTerminalApprovalPolicy');
      const request = policy?.({
        type: 'terminal/open',
        sessionId: id,
        cwd,
        dialect: dialect.id,
        executable: dialect.file,
      });
      if (!approvals || !policy) return open('automatic');
      return request ? approvals.request(id, request, invocation, open) : open('not-required');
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
    visible: canManage,
    execute: (args, { signal }, id) =>
      terminals.requireTerminal(id, args.id).send(args.input, args.timeoutMs ?? 250, signal),
  });
  register({
    name: 'terminal_read',
    access: 'always',
    description:
      'Read the terminal screen as text. Pass the previous revision to wait for newer output; the result replaces the earlier text instead of extending it.',
    parameters: Type.Object({ id: terminalId, revision, timeoutMs }, { additionalProperties: false }),
    visible: canManage,
    execute: (args, { signal }, id) =>
      terminals.requireTerminal(id, args.id).read(args.revision, args.timeoutMs ?? 0, signal),
  });
  register({
    name: 'terminal_list',
    access: 'always',
    description: 'List the open and exited terminals owned by this conversation.',
    parameters: Type.Object({}, { additionalProperties: false }),
    visible: canManage,
    execute: (_args, _context, id) => terminals.list(id),
  });
  register({
    name: 'terminal_close',
    access: 'normal',
    description: 'Close a terminal and discard its output.',
    parameters: Type.Object({ id: terminalId }, { additionalProperties: false }),
    visible: canManage,
    async execute(args, _context, id) {
      await terminals.close(terminals.requireTerminal(id, args.id));
      return { id: args.id, status: 'closed' };
    },
  });
}
