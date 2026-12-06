import type { Context } from 'mini-harness/cordis';
import { defineTool, type ToolDefinition } from '@mini-harness/tools/api';
import { DomainError } from '@mini-harness/platform/errors';
import { Type, type Static, type TSchema } from 'typebox';
import { terminalOpenDescriptor, type ShellApprovals } from './approval.ts';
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
  const terminals = manageTerminals(ctx, maxOutputBytes);

  const canOpen = (id: string) =>
    Boolean(
      sessions.get(id)?.workspaceId &&
        ctx.harnessProfileScopes.context(`session:${id}`).get('harnessProcess')?.startTerminal,
    );

  function register<Schema extends TSchema>(
    descriptor: Pick<ToolDefinition, 'name' | 'tags'>,
    description: string,
    parameters: Schema,
    execute: (args: Static<Schema>, id: string, signal: AbortSignal, caller: Context) => unknown,
    visible: (id: string) => boolean,
  ) {
    ctx.effect(() =>
      ctx.harnessTools.register({
        name: descriptor.name,
        visible,
        resolve: (id, caller = ctx) =>
          defineTool({
            ...descriptor,
            description,
            parameters,
            execute: (args, { signal }) =>
              approvals.execute(id, descriptor, signal, caller, async () => {
                const result = await execute(args, id, signal, caller);
                return { state: 'finished', content: [{ type: 'text', text: JSON.stringify(result) }] };
              }),
          }),
      }),
    );
  }

  register(
    terminalOpenDescriptor,
    'Open a persistent interactive terminal in this conversation.',
    Type.Object({ shell: shellArgument(shells.available) }, { additionalProperties: false }),
    async (args, id, signal, caller) => {
      const cwd = sessions.workspacePath(id);
      if (!cwd) throw new DomainError('unavailable', 'Terminal requires a workspace');
      const dialect = shells.select(args.shell);
      const command = { file: dialect.file, cwd, env: shellEnvironment(), args: dialect.terminal };
      return approvals.terminal(id, command, signal, caller, (grantSource, standing) => ({
        ...terminals.open(id, dialect.id, command, grantSource, standing),
        revision: 0,
      }));
    },
    canOpen,
  );

  register(
    { name: 'terminal_send' },
    'Write raw input to a terminal, then observe the screen or exit. Include \\r to press Enter. A timeout does not indicate command completion or failure.',
    Type.Object(
      {
        id: terminalId,
        input: Type.String({ minLength: 1, maxLength: 16000 }),
        timeoutMs,
      },
      { additionalProperties: false },
    ),
    async (args, id, signal) =>
      terminals.requireTerminal(id, args.id).send(args.input, args.timeoutMs ?? 250, signal),
    terminals.has,
  );

  register(
    { name: 'terminal_read' },
    'Read the terminal screen as text. Pass the previous revision to wait for newer output; the result replaces the earlier text instead of extending it.',
    Type.Object({ id: terminalId, revision, timeoutMs }, { additionalProperties: false }),
    async (args, id, signal) =>
      terminals.requireTerminal(id, args.id).read(args.revision, args.timeoutMs ?? 0, signal),
    terminals.has,
  );

  register(
    { name: 'terminal_list' },
    'List the open and exited terminals owned by this conversation.',
    Type.Object({}, { additionalProperties: false }),
    (_args, id) => terminals.list(id),
    (id) => canOpen(id) || terminals.has(id),
  );
  register(
    { name: 'terminal_close' },
    'Close a terminal and discard its output.',
    Type.Object({ id: terminalId }, { additionalProperties: false }),
    async (args, id) => {
      await terminals.close(terminals.requireTerminal(id, args.id));
      return { id: args.id, status: 'closed' };
    },
    terminals.has,
  );
}
