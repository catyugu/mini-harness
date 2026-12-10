import { transcriptMessage } from './transcript.ts';
import { defineProjection } from '@mini-harness/sessions/projection';
import { scheduler } from 'node:timers/promises';
import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import type { Sessions } from '@mini-harness/sessions/records';

const searchMessages = defineProjection({
  source: 'branch',
  initial: () => [] as string[],
  apply(messages, entry) {
    const data = transcriptMessage(entry);
    if (!data || data.message.role === 'toolResult') return;
    messages.push(
      (
        data.presentation?.userText ??
        data.message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ')
      ).slice(0, 32768),
    );
    if (messages.length > 500) messages.shift();
  },
  view: (messages) => messages,
});

export async function searchSessions(sessions: Sessions, query: string, signal: AbortSignal) {
  if (query.length < 2) return [];
  const literal = new RegExp(query.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&'), 'iu');
  function find(
    id: string,
    field: SessionSearchResult['field'],
    text: string,
  ): SessionSearchResult | undefined {
    const match = literal.exec(text);
    if (!match) return;
    const end = match.index + match[0].length;
    if (field === 'title') return { id, field, snippet: text, match: [match.index, end] };
    const left = Math.max(0, match.index - 36),
      right = Math.min(text.length, end + 36);
    const prefix = left ? '…' : '';
    return {
      id,
      field,
      snippet: prefix + text.slice(left, right) + (right < text.length ? '…' : ''),
      match: [match.index - left + prefix.length, end - left + prefix.length],
    };
  }
  const hits: SessionSearchResult[] = [];
  const candidates = sessions.list().slice(-500).reverse();
  for (const [index, { id, title }] of candidates.entries()) {
    if (index % 10 === 0) {
      await scheduler.yield();
      signal.throwIfAborted();
    }
    let hit = find(id, 'title', title);
    if (!hit && !sessions.logError(id)) {
      const messages = sessions.inspectLog(id, (log) => searchMessages(log));
      for (let index = messages.length - 1; index >= 0; index--) {
        hit = find(id, 'message', messages[index]!);
        if (hit) break;
      }
    }
    if (hit) hits.push(hit);
    if (hits.length === 50) break;
  }
  return hits;
}
