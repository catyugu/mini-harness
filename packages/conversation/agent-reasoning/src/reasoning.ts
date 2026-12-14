import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@mini-harness/agent';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';

const kind = 'reasoning';
const title = 'Thinking';

/** Associate live reasoning with its single durable assistant message. */
export function reasoningRecords() {
  return (event: AgentEvent, sink: RecordPublisher) => {
    let id = sink.live.find((record) => record.kind === kind)?.id;
    if (event.type === 'thinking') {
      if (!id) {
        id = randomUUID();
        sink.set({ id, kind, title });
      }
      sink.append(id, 'text', event.text);
      return;
    }
    if (event.type === 'assistant-start') {
      if (id) sink.remove(id);
      return;
    }
    if (event.type !== 'assistant') return;
    if (event.message.content.some((part) => part.type === 'thinking' && part.thinking && !part.redacted))
      return [{ kind, title, id: id ?? randomUUID(), source: ['data', 'message', 'content'] }];
    if (id) sink.remove(id);
  };
}
