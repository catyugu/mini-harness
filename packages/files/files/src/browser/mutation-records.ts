import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import type { BrowserPrimitives, DiffPart } from '@mini-harness/ui-primitives/api';
import type { Context } from 'mini-harness/cordis';

function recordedArgs(args: unknown) {
  return args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
}

function fileSummary(tool: ToolView) {
  const { path } = recordedArgs(tool.arguments);
  if (typeof path !== 'string') return;
  const label = document.createElement('span');
  label.className = 'ui-truncate ui-fill';
  label.textContent = path;
  label.title = path;
  return label;
}

function writeInput({ arguments: args }: ToolView) {
  const { content } = recordedArgs(args);
  if (typeof content !== 'string') return;
  const body = document.createElement('pre');
  body.className = 'code-block';
  body.textContent = content;
  return body;
}

function replacement(before: string, after: string): DiffPart[] {
  const removed = before.match(/[^\n]*\n|[^\n]+/g) ?? [];
  const added = after.match(/[^\n]*\n|[^\n]+/g) ?? [];
  let start = 0;
  while (start < removed.length && start < added.length && removed[start] === added[start]) start++;
  while (removed.length > start && added.length > start && removed.at(-1) === added.at(-1)) {
    removed.pop();
    added.pop();
  }

  const normalize = (text: string) => text.replace(/\r\n/g, '\n').replace(/\n$/, '');
  const showEndings = normalize(before) === normalize(after);
  const endingMark = (ending: string) => (showEndings ? (ending === '\r\n' ? ' ␍␊' : ' ␊') : '');
  const format = (lines: string[], prefix: string) =>
    lines
      .slice(start)
      .map((line) => prefix + line.replace(/\r?\n$/, endingMark))
      .join('\n');
  const parts: DiffPart[] = [];
  if (removed.length > start) parts.push({ tone: 'removed', text: format(removed, '-') });
  if (added.length > start) parts.push({ tone: 'added', text: format(added, '+') });
  return parts;
}

function editInput({ arguments: args }: ToolView, diffBlock: BrowserPrimitives['diffBlock']) {
  const { edits } = recordedArgs(args);
  if (!Array.isArray(edits)) return;
  const parts: DiffPart[] = [];
  let remaining = 16_384;
  for (const edit of edits) {
    const { oldText, newText } = recordedArgs(edit);
    if (typeof oldText !== 'string' || typeof newText !== 'string') continue;
    const before = oldText.slice(0, Math.max(Math.floor(remaining / 2), remaining - newText.length));
    const after = newText.slice(0, remaining - before.length);
    const change = replacement(before, after);
    if (parts.length && change.length) parts.push({ text: '' });
    parts.push(...change);
    remaining -= oldText.length + newText.length;
    if (remaining < 0) {
      parts.push({ tone: 'muted', text: '… Edit preview truncated.' });
      break;
    }
  }
  return parts.length ? diffBlock(parts) : null;
}

export function registerMutationRecords(ctx: Context) {
  const { diffBlock } = ctx.miniPrimitives;
  for (const [name, input] of Object.entries({ write: writeInput, edit: editInput })) {
    ctx.effect(() =>
      ctx.miniMessages.registerRecord(
        toolRecordOwner,
        name,
        toolCard({
          summary: fileSummary,
          input: (tool) => {
            if (tool.state === 'running') return null;
            if (tool.state === 'finished') return input(tool, diffBlock);
          },
        }),
      ),
    );
  }
}
