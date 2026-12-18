import type { ReadonlyData } from '@mini-harness/transport/shared';
import { defineRemoteService, type Remote } from '@mini-harness/transport/shared';
import { Type, type Static } from 'typebox';
import type { ToolUpdate } from '@mini-harness/tools';
import { taskStates } from '@mini-harness/tasks';
import { TextPartSchema } from '@mini-harness/llm';
const content = Type.Array(
  Type.Union([
    TextPartSchema,
    Type.Object({ type: Type.Literal('image'), data: Type.String(), mimeType: Type.String() }),
  ]),
);
export const WorkSchema = Type.Object({
  id: Type.String(),
  tool: Type.String(),
  name: Type.String(),
  arguments: Type.Record(Type.String(), Type.Unknown()),
  state: Type.Enum(taskStates),
  createdAt: Type.String(),
  startedAt: Type.Optional(Type.String()),
  finishedAt: Type.Optional(Type.String()),
  cancellationRequested: Type.Boolean(),
  outputCursor: Type.Number(),
  error: Type.Optional(Type.String()),
  progress: Type.Optional(Type.Object({ content: Type.Optional(content) })),
  result: Type.Optional(
    Type.Object({
      content: Type.Array(Type.String()),
      toolState: Type.Enum(['finished', 'error', 'skipped', 'denied', 'cancelled']),
      details: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    }),
  ),
});
export const WorkOutputSchema = Type.Object({
  cursor: Type.Number(),
  truncated: Type.Boolean(),
  chunks: Type.Array(
    Type.Object({ start: Type.Number(), end: Type.Number(), channel: Type.String(), text: Type.String() }),
  ),
});
export const backgroundRemote = defineRemoteService('remote.background', {
  list: {
    method: 'GET',
    path: '/api/sessions/:id/background',
    input: Type.Object({ id: Type.String() }),
    output: Type.Array(WorkSchema),
  },
  output: {
    method: 'GET',
    path: '/api/sessions/:id/background/:work/output',
    input: Type.Object({
      id: Type.String(),
      work: Type.String(),
      after: Type.Optional(Type.Integer({ minimum: 0 })),
    }),
    output: WorkOutputSchema,
  },
  cancel: {
    method: 'DELETE',
    path: '/api/sessions/:id/background/:work',
    input: Type.Object({ id: Type.String(), work: Type.String() }),
    output: Type.Object({ cancelled: Type.Boolean() }),
  },
});

export type Work = Omit<Static<typeof WorkSchema>, 'progress'> & { progress?: ToolUpdate };
export type WorkOutput = Static<typeof WorkOutputSchema>;
export type OutputChunk = WorkOutput['chunks'][number];

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.background': Remote.Client<typeof backgroundRemote>;
  }
}

export interface BackgroundPort {
  list(sessionId: string): readonly ReadonlyData<Work>[];
  output(sessionId: string, id: string, cursor?: number): WorkOutput;
  cancel(sessionId: string, id: string): boolean;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessBackground: BackgroundPort;
  }
  interface Events {
    'background/changed'(sessionId: string): void;
  }
}
