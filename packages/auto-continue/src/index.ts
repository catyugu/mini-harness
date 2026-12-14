import {
  Type,
  type Static,
  defineRemoteService,
  endpoint,
  type Remote,
} from '@mini-harness/transport/endpoint';
import { publicConfigSchema } from '@mini-harness/platform/config';

export const modes = ['off', 'recovery', 'loop'] as const;
const mode = Type.Enum(['default', ...modes] as const);
export type Mode = Static<typeof mode>;
const duration = (value: number) => Type.Integer({ minimum: 0, maximum: 2147483647, default: value });
const prompt = (value: string) =>
  Type.String({ minLength: 1, maxLength: 4000, pattern: '\\S', default: value });
export const ConfigSchema = publicConfigSchema(
  Type.Object(
    {
      defaultMode: Type.Enum(modes, { default: 'recovery' }),
      graceMs: duration(3000),
      cooldownMs: duration(20000),
      maxBackoffMs: duration(300000),
      maxRetries: Type.Integer({ minimum: 0, maximum: 10, default: 3 }),
      resumeOnStartup: Type.Boolean({ default: true }),
      resumeWindowMs: duration(900000),
      resumeSubagents: Type.Boolean({ default: false }),
      maxLoopIterations: Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
      continuePrompt: prompt('Continue the original task from committed progress.'),
      loopPrompt: prompt(
        'Review the original request and acceptance criteria. Complete only remaining authorized work. Do not expand scope.',
      ),
      stopMarker: Type.String({ pattern: '^\\S+$', maxLength: 100, default: '[DONE]' }),
    },
    { additionalProperties: false },
  ),
);
const path = '/api/sessions/:id/auto-continue';
const output = Type.Object({ mode, paused: Type.Boolean(), pending: Type.Boolean() });
export const continuation = defineRemoteService('remote.continuation', {
  read: endpoint({ method: 'GET', path, input: Type.Object({ id: Type.String() }), output }),
  change: endpoint({
    method: 'POST',
    path,
    input: Type.Object({
      id: Type.String(),
      action: Type.Enum(['default', ...modes, 'pause', 'resume'] as const),
    }),
    output,
  }),
});
declare module '@mini-harness/cordis' {
  interface Context {
    'remote.continuation': Remote.Client<typeof continuation>;
  }
}
