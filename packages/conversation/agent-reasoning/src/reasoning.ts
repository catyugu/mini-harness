import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@mini-harness/agent';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';

const kind = 'reasoning';
const title = 'Thinking';

/** Associate live reasoning with its single durable assistant message. */
export function reasoningRecords(event: AgentEvent, sink: RecordPublisher) {
  let id = sink.live.find((record) => record.kind === kind)?.id;
  if (event.type === 'thinking') {
    if (!id) {
      id = randomUUID();
      sink.set({ id, kind, title });
    }
    sink.append(id, 'text', event.text);
  } else if (
    event.type === 'assistant' &&
    event.message.content.some((part) => part.type === 'thinking' && part.thinking && !part.redacted)
  ) {
    sink.present({
      kind,
      title,
      ...(id === undefined ? {} : { id }),
      source: ['data', 'message', 'content'],
    });
  } else if (id && (event.type === 'assistant' || event.type === 'assistant-start')) sink.remove(id);
}
