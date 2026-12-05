import { transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import { scheduler } from 'node:timers/promises';
import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import type { SessionStore } from '@mini-harness/sessions/records';

export async function searchSessions(sessions: SessionStore, query: string, signal: AbortSignal) {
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
    if (!hit) {
      const messages =
        sessions.inspectLog(id, (log) =>
          log
            .branch()
            .flatMap((entry) => {
              const data = transcriptMessage(entry);
              return data && data.message.role !== 'toolResult' ? [data] : [];
            })
            .slice(-500),
        ) ?? [];
      for (const { message, presentation } of messages.reverse()) {
        const content =
          presentation?.userText ??
          message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ');
        hit = find(id, 'message', content.slice(0, 32768));
        if (hit) break;
      }
    }
    if (hit) hits.push(hit);
    if (hits.length === 50) break;
  }
  return hits;
}
