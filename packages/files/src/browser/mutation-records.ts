import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import { diffBlock, type DiffLine } from '@mini-harness/ui-primitives/primitives';
import type { Context } from 'mini-harness/cordis';

function recordedArgs(args: unknown) {
  return args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
}

function* changedEdits({ arguments: args }: ToolView) {
  const { edits } = recordedArgs(args);
  if (!Array.isArray(edits)) return;
  for (const edit of edits) {
    const { oldText, newText } = recordedArgs(edit);
    if (typeof oldText !== 'string' || typeof newText !== 'string' || oldText === newText) continue;
    const before = oldText.match(/[^\n]*\n|[^\n]+/g) ?? [];
    const after = newText.match(/[^\n]*\n|[^\n]+/g) ?? [];
    let start = 0;
    let beforeEnd = before.length;
    let afterEnd = after.length;
    while (start < beforeEnd && start < afterEnd && before[start] === after[start]) start++;
    while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
      beforeEnd--;
      afterEnd--;
    }
    yield { removed: before.slice(start, beforeEnd), added: after.slice(start, afterEnd) };
  }
}

function fileSummary(tool: ToolView) {
  const { path } = recordedArgs(tool.arguments);
  if (typeof path !== 'string') return;
  const summary = document.createElement('span');
  summary.className = 'ui-row ui-fill';
  const label = document.createElement('span');
  label.className = 'ui-truncate ui-fill';
  label.textContent = path;
  label.title = path;
  summary.append(label);
  if (tool.state === 'finished' && tool.name === 'edit') {
    let added = 0;
    let removed = 0;
    for (const edit of changedEdits(tool)) {
      added += edit.added.length;
      removed += edit.removed.length;
    }
    if (added || removed) {
      const counts = document.createElement('span');
      counts.className = 'ui-fixed';
      counts.textContent = `+${added} −${removed}`;
      summary.append(counts);
    }
  }
  return summary;
}

function writeInput({ arguments: args, state }: ToolView) {
  const { content } = recordedArgs(args);
  if (state !== 'finished' || typeof content !== 'string') return null;
  const body = document.createElement('pre');
  body.className = 'code-block';
  body.textContent = content;
  return body;
}

function editInput(tool: ToolView) {
  if (tool.state !== 'finished') return null;
  const rows: DiffLine[] = [];
  for (const { removed, added } of changedEdits(tool)) {
    if (rows.length) rows.push({ text: '' });
    for (const line of removed) rows.push({ text: '-' + line.replace(/\r?\n$/, ''), tone: 'removed' });
    for (const line of added) rows.push({ text: '+' + line.replace(/\r?\n$/, ''), tone: 'added' });
  }
  return rows.length ? diffBlock(rows) : null;
}

export function registerMutationRecords(ctx: Context) {
  for (const [name, input] of Object.entries({ write: writeInput, edit: editInput })) {
    ctx.effect(() =>
      ctx.miniMessages.registerRecord(toolRecordOwner, name, toolCard({ summary: fileSummary, input })),
    );
  }
}
