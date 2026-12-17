import type { ConversationPort } from '@catyugu/mini-harness/conversation';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { Sessions } from '@catyugu/mini-harness/sessions';
import type { RunExecution } from '@catyugu/mini-harness/run-execution';

export const inject = ['harnessSessions', 'harnessConversation'];
export const provide = ['harnessRunExecution'];

export function apply(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  const conversation: ConversationPort = ctx.harnessConversation;
  ctx.provide('harnessRunExecution', {
    async execute(_scope, sessionId, input) {
      let text = '';
      const received = await input.advance({
        prepare: async (item) => {
          if (item.imageCount) return 'This example Run accepts text only';
          text = item.text;
          return { content: [{ type: 'text', text }] };
        },
      });
      if (!received) return;
      input.task.signal.throwIfAborted();
      const records = conversation.records(sessionId);
      const id = input.task.id + ':echo';
      records.set({
        id,
        kind: 'status',
        title: 'Echo',
      });
      records.append(id, 'text', 'Preparing echo');
      sessions.records(sessionId, records.owner).append({}, { id, kind: 'status', title: 'Echo complete' });
      const answer = 'Scoped echo: ' + text;
      input.assistant({
        role: 'assistant',
        content: [{ type: 'text', text: answer }],
        stopReason: 'stop',
        timestamp: Date.now(),
      });
    },
  } satisfies RunExecution);
}
