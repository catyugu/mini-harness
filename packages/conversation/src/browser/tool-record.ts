import type { Context } from 'mini-harness/cordis';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation-execution/stream';
import { icon } from '@mini-harness/ui-primitives/icons';
import { imageMime } from './conversation/attachment-card.ts';
import type { RecordRenderer } from './history-api.ts';
import { textOf } from './conversation/timeline.ts';

export type ToolView = ToolDisplay & { streams?: Readonly<Record<string, string>> };
type Renderer = (tool: ToolView, signal: AbortSignal) => HTMLElement | undefined;

export { toolRecordOwner };

export function toolCard(
  parts: Partial<Record<'status' | 'summary' | 'body' | 'action', Renderer>> = {},
): RecordRenderer {
  return (record, { signal, subscribe }) => {
    const item = document.createElement('details');
    let rendering: AbortController | undefined;
    signal.addEventListener('abort', () => rendering?.abort(), { once: true });
    const update: Parameters<typeof subscribe>[0] = ({ content, streams }) => {
      rendering?.abort();
      rendering = new AbortController();
      const lifetime = rendering.signal;
      const data: ToolView = { ...(content as ToolDisplay), streams };
      const render = (renderer: Renderer | undefined) => {
        if (!renderer) return;
        const child = new AbortController();
        try {
          const node = renderer(data, AbortSignal.any([lifetime, child.signal]));
          if (node) return node;
        } catch (error) {
          console.error('Conversation extension failed', error);
        }
        child.abort();
      };
      item.className = 'tool-card ui-record ui-disclosure';
      item.dataset.state = data.state;
      const summary = document.createElement('summary');
      const name = document.createElement('strong');
      name.className = 'ui-record-label';
      name.textContent = data.name.replaceAll('_', ' ');
      name.title = data.name;
      const status = document.createElement('span');
      status.className = 'tool-state';
      const labels: Record<string, string> = {
        finished: 'Done',
        running: 'Running',
        denied: 'Denied',
        skipped: 'Skipped',
        cancelled: 'Cancelled',
        error: 'Failed',
      };
      const customStatus = render(parts.status);
      if (customStatus) status.append(customStatus);
      else status.textContent = labels[data.state] ?? data.state;
      summary.append(icon('chevron'), name);
      const elapsed = data.elapsedMs;
      if (elapsed !== undefined && Number.isFinite(elapsed)) {
        const duration = document.createElement('span');
        duration.className = 'tool-duration';
        duration.textContent =
          elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s';
        summary.append(duration);
      }
      const annotation = render(parts.summary);
      if (annotation) summary.append(annotation);
      summary.append(status);
      const body = document.createElement('div');
      body.className = 'tool-content';
      if (data.arguments !== undefined) {
        const args = document.createElement('pre');
        args.className = 'tool-arguments code-block';
        args.textContent = JSON.stringify(data.arguments, null, 2);
        body.append(args);
      }
      const custom = render(parts.body);
      if (custom) body.append(custom);
      const output = custom ? '' : textOf(data.content) || Object.values(data.streams ?? {}).join('');
      if (output) {
        const result = document.createElement('pre');
        result.className = 'code-block';
        result.textContent = output;
        body.append(result);
      }
      for (const block of data.content ?? []) {
        if (block.type !== 'image' || !imageMime.test(block.mimeType) || !block.data) continue;
        const img = document.createElement('img');
        img.alt = 'Tool output';
        img.loading = 'lazy';
        img.src = 'data:' + block.mimeType + ';base64,' + block.data;
        body.append(img);
      }
      const action = render(parts.action);
      if (action) {
        body.append(action);
      }
      const oldSummary = item.firstElementChild;
      const oldBody = item.lastElementChild;
      if (oldSummary && oldBody) {
        oldSummary.replaceChildren(...summary.children);
        oldBody.replaceWith(body);
      } else item.append(summary, body);
    };
    update(record);
    subscribe(update);
    return item;
  };
}

export default {
  inject: ['miniMessages'],
  apply(ctx: Context) {
    ctx.effect(() => ctx.miniMessages.registerRecord(toolRecordOwner, '*', toolCard()));
  },
};
