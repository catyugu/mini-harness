import { scopeOf } from '@catyugu/mini-harness/scopes';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { Sessions } from '@catyugu/mini-harness/sessions';
import type { ToolFactory } from '@catyugu/mini-harness/tools';
import type { ToolProjection } from '@catyugu/mini-harness/tool-presentation/shared';
import type { Greeting } from './index.ts';

export const inject = ['exampleGreeting', 'harnessTools', 'harnessSessions'];

export function greetingFor(sessionId: string, greeting: Greeting): ToolFactory {
  return {
    name: 'scoped_greeting',
    visible: (id) => id === sessionId,
    resolve(id, get) {
      return {
        name: 'scoped_greeting',
        access: 'always',
        label: 'Scoped greeting',
        description: 'Return a greeting for this conversation.',
        parameters: { type: 'object', properties: {} },
        async execute() {
          const text = greeting.greet(id) + (get('exampleSuffix') ?? '');
          return { state: 'finished', content: [{ type: 'text', text }] };
        },
      };
    },
  };
}

export function apply(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  const session = sessions.list().find(({ id }) => sessions.scope(id) === scopeOf(ctx));
  if (!session) throw new Error('Mount the greeting tool in a session scope.');
  if (session.ownerId !== null) return;
  ctx.harnessTools.register(greetingFor(session.id, ctx.exampleGreeting));
  ctx.on('tool-presentation/content', ({ tool, content }: ToolProjection) =>
    tool === 'scoped_greeting' ? [{ type: 'text', text: 'Greeting returned.' }] : content,
  );
}
