import { scopeOf } from '@catyugu/mini-harness/scopes';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { Sessions } from '@catyugu/mini-harness/sessions';
import type { ToolPort } from '@catyugu/mini-harness/tools';
import type { ToolProjection } from '@catyugu/mini-harness/tool-presentation';
import type { Greeting } from '../../greeting-service/src/plugin.ts';

export const inject = ['exampleGreeting', 'harnessTools', 'harnessSessions'];

export function apply(ctx: Context) {
  const greeting: Greeting = ctx.exampleGreeting;
  const tools: ToolPort = ctx.harnessTools;
  const sessions: Sessions = ctx.harnessSessions;
  const sessionId = sessions.list().find(({ id }) => sessions.scope(id) === scopeOf(ctx))!.id;
  tools.register({
    name: 'scoped_greeting',
    access: 'always',
    label: 'Scoped greeting',
    description: 'Return a greeting for this conversation.',
    parameters: { type: 'object', properties: {} },
    async execute() {
      return { state: 'finished', content: [{ type: 'text', text: greeting.greet(sessionId) }] };
    },
  });
  ctx.on('tool-presentation/content', ({ tool, content }: ToolProjection) =>
    tool === 'scoped_greeting' ? [{ type: 'text', text: 'Greeting returned.' }] : content,
  );
}
