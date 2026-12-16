import {
  defineRemoteService,
  endpoint,
  Type,
  type OutputOf,
  type Remote,
} from '@mini-harness/transport/endpoint';
import { publicConfigSchema } from '@mini-harness/platform/config';
import type { ApprovalRequest } from '@mini-harness/approval';

export const shellIds = ['sh', 'bash', 'zsh', 'pwsh', 'powershell', 'cmd'] as const;
export type ShellDialect = (typeof shellIds)[number];
export const defaultShell = 'auto';
export type ShellSetting = ShellDialect | typeof defaultShell;

/** Facts of a proposed operation, before approval or process admission. */
export type TerminalOperation = {
  sessionId: string;
  cwd: string;
  dialect: ShellDialect;
  executable: string;
} & ({ type: 'shell'; command: string } | { type: 'terminal/open' });

export type TerminalApprovalPolicy = (operation: Readonly<TerminalOperation>) => ApprovalRequest | undefined;

export const shellLimits = {
  timeoutMs: {
    title: 'Command timeout (ms)',
    description: 'Default command timeout. Agents may override it for individual commands.',
    minimum: 1,
    maximum: 86400000,
    default: 120000,
  },
  maxOutputBytes: {
    title: 'Output limit (bytes)',
    description:
      'Shell: output beyond this limit per stream is saved to a temporary file. Terminal: maximum size of one text snapshot, which also sets the screen history capacity.',
    minimum: 1,
    maximum: 1048576,
    default: 64000,
  },
};

export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      shell: Type.Enum([defaultShell, ...shellIds], { type: 'string', default: defaultShell }),
      executables: Type.Optional(
        Type.Partial(
          Type.Object(Object.fromEntries(shellIds.map((id) => [id, Type.String({ minLength: 1 })]))),
        ),
      ),
      timeoutMs: Type.Integer(shellLimits.timeoutMs),
      maxOutputBytes: Type.Integer(shellLimits.maxOutputBytes),
    },
    { additionalProperties: false },
  ),
);

export const terminalRemote = defineRemoteService('remote.terminal', {
  dialects: endpoint({
    method: 'GET',
    path: '/api/shell/dialects',
    input: Type.Object({}),
    output: Type.Array(
      Type.Object({
        id: Type.Enum(shellIds),
        title: Type.String(),
        executable: Type.Optional(Type.String()),
      }),
    ),
  }),
});

/** Interpreter discovery result shown in Settings. */
export type ShellInfo = OutputOf<typeof terminalRemote.endpoints.dialects>[number];

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.terminal': Remote.Client<typeof terminalRemote>;
    harnessTerminalApprovalPolicy: TerminalApprovalPolicy;
  }
}
