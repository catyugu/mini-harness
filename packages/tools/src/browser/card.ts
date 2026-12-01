import type { Context } from 'mini-harness/cordis';
import { recordRow } from '@mini-harness/ui-primitives/primitives';
import type { ToolView } from './api.ts';

const labels: Record<ToolView['state'], string> = {
  finished: 'Done',
  running: 'Running',
  'awaiting-user': 'Waiting for user',
  denied: 'Denied',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  error: 'Failed',
};

export function toolCard(ctx: Context, data: ToolView, signal: AbortSignal) {
  const views = ctx.miniToolViews;
  const name = document.createElement('strong');
  name.textContent = data.name.replaceAll('_', ' ');
  name.title = data.name;
  const status = document.createElement('span');
  status.className = 'tool-state';
  const customStatus = views.render(data, signal, 'status');
  if (customStatus) status.append(customStatus);
  else status.textContent = labels[data.state];
  const trailing: HTMLElement[] = [];
  if (data.elapsedMs !== undefined) {
    const elapsed = data.elapsedMs;
    const duration = document.createElement('span');
    duration.className = 'tool-duration';
    duration.textContent = elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s';
    trailing.push(duration);
  }
  const annotation = views.render(data, signal, 'summary');
  if (annotation) trailing.push(annotation);
  trailing.push(status);
  const body = document.createElement('div');
  body.className = 'tool-content';
  if (data.arguments !== undefined) {
    const args = document.createElement('pre');
    args.className = 'tool-arguments code-block';
    args.textContent = JSON.stringify(data.arguments, null, 2);
    body.append(args);
  }
  const custom = views.render(data, signal);
  if (custom) body.append(custom);
  const output = custom
    ? ''
    : (data.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n') ||
      Object.values(data.streams ?? {}).join('');
  if (output) {
    const result = document.createElement('pre');
    result.className = 'code-block';
    result.textContent = output;
    body.append(result);
  }
  for (const block of data.content ?? []) {
    if (block.type !== 'image' || !/^image\/(?:png|jpeg|gif|webp)$/.test(block.mimeType) || !block.data)
      continue;
    const img = document.createElement('img');
    img.alt = 'Tool output';
    img.loading = 'lazy';
    img.src = 'data:' + block.mimeType + ';base64,' + block.data;
    body.append(img);
  }
  const action = views.render(data, signal, 'action');
  if (action) body.append(action);
  const card = recordRow(name, body, trailing);
  card.classList.add('tool-card');
  card.dataset.state = data.state;
  return card;
}
