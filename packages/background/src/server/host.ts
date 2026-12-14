import type { Context, Plugin } from '@mini-harness/cordis';
import { Type } from 'typebox';
import { DomainError } from '@mini-harness/platform/errors';
import { defineTool } from '@mini-harness/tools';
import { Background } from './work.ts';

const json = (data: unknown) => ({
  state: 'finished' as const,
  content: [{ type: 'text' as const, text: JSON.stringify(data) }],
});

function setup(ctx: Context) {
  const work = new Background(ctx);
  ctx.provide('harnessBackground', work);
  ctx.effect(() => {
    const unregister = ctx.harnessSessions.registerResources({
      busy: (id) => work.busy(id),
      drain: (ids) => work.drain(ids),
    });
    return () => work.settle().finally(unregister);
  });
  ctx.on('harness/start', () => work.recover());
  ctx.on('conversation/tool-acknowledgements', ({ sessionId }, fact) => {
    const workId = fact.details?.workId;
    if (
      fact.toolName === 'background_control' &&
      typeof workId === 'string' &&
      work.settled(sessionId, workId)
    )
      return [{ namespace: 'background', key: workId + ':settled' }];
  });
  ctx.harnessTools.register({
    name: 'start_background',
    resolve: (id) =>
      defineTool({
        name: 'start_background',
        access: 'normal',
        label: 'Background work',
        description:
          'Start an eligible tool independently. Use background_control with the returned work ID.',
        parameters: Type.Object({
          tool: Type.String(),
          arguments: Type.Record(Type.String(), Type.Unknown()),
        }),
        async execute(args, { callId, signal }) {
          signal.throwIfAborted();
          const receipt = work.start(id, args.tool, args.arguments, callId);
          return { ...json(receipt), details: receipt };
        },
      }),
  });
  ctx.harnessTools.register({
    name: 'background_control',
    resolve: (id) =>
      defineTool({
        name: 'background_control',
        access: 'normal',
        label: 'Background work',
        description:
          'List, inspect, read output from, await, or cancel independent tool work in this conversation.',
        parameters: Type.Object({
          action: Type.Union(
            (['list', 'status', 'output', 'wait', 'cancel'] as const).map((action) => Type.Literal(action)),
          ),
          workId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
          cursor: Type.Optional(Type.Integer({ minimum: 0 })),
        }),
        isConcurrencySafe: ({ action }) => action !== 'wait',
        async execute({ action, workId, cursor }, context) {
          if (action === 'list') return json(work.list(id).map(({ result: _, ...item }) => item));
          if (!workId) throw new DomainError('invalid_input', 'A background work ID is required');
          if (action === 'output') return json(work.output(id, workId, cursor));
          if (action === 'wait')
            return {
              ...json(await work.wait(id, workId, context)),
              details: { workId },
            };
          if (action === 'cancel') work.cancel(id, workId);
          return json(work.status(id, workId));
        },
      }),
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessTasks', 'harnessTools', 'harnessSessions', 'harnessConversation', 'harnessProfileScopes'],
  provide: ['harnessBackground'],
  apply: setup,
};

export default plugin;
