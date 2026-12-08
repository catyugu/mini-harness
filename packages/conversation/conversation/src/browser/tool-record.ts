import type { Context } from 'mini-harness/cordis';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import { icon } from '@mini-harness/ui-components';
import { fromMarkup, required } from '@mini-harness/ui-components';
import { imageMimeType } from '@mini-harness/input/attachment';
import type { RecordRenderer } from './history-api.ts';
import { textOf } from './conversation/timeline.ts';

export type ToolView = ToolDisplay & { streams?: Readonly<Record<string, string>> };
type Renderer = (tool: ToolView, signal: AbortSignal) => HTMLElement | 'hidden' | undefined;

export { toolRecordOwner };

export function toolCard(
  parts: Partial<Record<'status' | 'summary' | 'input' | 'output' | 'action', Renderer>> = {},
): RecordRenderer {
  return (record, { signal, subscribe }) => {
    const item = fromMarkup(`<details class="tool-card ui-record ui-disclosure">
      <summary><strong class="ui-record-label"></strong><span class="tool-state"></span></summary>
      <div class="tool-content"></div>
    </details>`);
    const summary = required(item.querySelector('summary'));
    const name = required(summary.querySelector('strong'));
    const status = required(summary.querySelector('span'));
    const body = required(item.querySelector('.tool-content'));
    const disclosure = icon('chevron');
    let rendering: AbortController | undefined;
    signal.addEventListener('abort', () => rendering?.abort(), { once: true });
    const update: Parameters<typeof subscribe>[0] = ({ content, streams }) => {
      rendering?.abort();
      rendering = new AbortController();
      const lifetime = rendering.signal;
      const data: ToolView = { ...(content as ToolDisplay), streams };
      const render = (renderer?: Renderer) => {
        if (!renderer) return;
        const child = new AbortController();
        try {
          const node = renderer(data, AbortSignal.any([lifetime, child.signal]));
          if (!node || node === 'hidden') child.abort();
          return node;
        } catch (error) {
          console.error('Conversation extension failed', error);
        }
        child.abort();
      };
      item.dataset.state = data.state;
      name.textContent = data.name.replaceAll('_', ' ');
      name.title = data.name;
      const heading: (HTMLElement | SVGElement)[] = [disclosure, name];
      const labels: Record<string, string> = {
        finished: 'Done',
        running: 'Running',
        denied: 'Denied',
        skipped: 'Skipped',
        cancelled: 'Cancelled',
        error: 'Failed',
      };
      const customStatus = render(parts.status);
      status.replaceChildren(customStatus && customStatus !== 'hidden' ? customStatus : labels[data.state]);
      const annotation = render(parts.summary);
      if (annotation && annotation !== 'hidden') heading.push(annotation);
      const elapsed = data.elapsedMs;
      if (elapsed !== undefined && Number.isFinite(elapsed)) {
        const duration = document.createElement('span');
        duration.className = 'tool-duration';
        duration.textContent =
          elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s';
        heading.push(duration);
      }
      summary.replaceChildren(...heading, status);
      body.replaceChildren();
      const input = render(parts.input);
      if (input && input !== 'hidden') body.append(input);
      else if (input === undefined && data.arguments !== undefined) {
        const args = document.createElement('pre');
        args.className = 'tool-arguments code-block';
        args.textContent = JSON.stringify(data.arguments, null, 2);
        body.append(args);
      }
      const output = render(parts.output);
      if (output && output !== 'hidden') body.append(output);
      else if (output === undefined) {
        const text = textOf(data.content) || Object.values(data.streams ?? {}).join('');
        if (text) {
          const result = document.createElement('pre');
          result.className = 'code-block';
          result.textContent = text;
          body.append(result);
        }
        for (const block of data.content ?? []) {
          if (block.type !== 'image' || !imageMimeType.test(block.mimeType) || !block.data) continue;
          const img = document.createElement('img');
          img.alt = 'Tool output';
          img.loading = 'lazy';
          img.src = 'data:' + block.mimeType + ';base64,' + block.data;
          body.append(img);
        }
      }
      const action = render(parts.action);
      if (action && action !== 'hidden') body.append(action);
    };
    update(record);
    subscribe(update);
    return item;
  };
}

export default {
  inject: ['miniMessages'],
  apply(ctx: Context) {
    ctx.miniMessages.registerRecord(toolRecordOwner, '*', toolCard());
  },
};
