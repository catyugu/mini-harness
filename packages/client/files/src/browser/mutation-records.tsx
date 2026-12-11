import type { ToolView, ToolViewProps } from '@mini-harness/client-conversation/browser/tool-view';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { DiffBlock, FileTypeIcon, type DiffPart } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';

function recordedArgs(args: unknown) {
  return args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
}

function fileSummary(tool: ToolView) {
  const { path } = recordedArgs(tool.arguments);
  if (typeof path !== 'string') return;
  return (
    <span className="ui-truncate ui-fill" title={path}>
      <FileTypeIcon path={path} />
      {path}
    </span>
  );
}

function writeInput({ arguments: args }: ToolView) {
  const { content } = recordedArgs(args);
  if (typeof content !== 'string') return;
  return <pre className="code-block">{content}</pre>;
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
  const endingMark = (ending: string) => {
    if (!showEndings) return '';
    return ending === '\r\n' ? ' ␍␊' : ' ␊';
  };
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

function editInput({ arguments: args }: ToolView, t: TranslateNS<'files'>) {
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
      parts.push({ tone: 'muted', text: t('truncatedEdit') });
      break;
    }
  }
  return parts.length ? <DiffBlock parts={parts} /> : null;
}

export function registerMutationRecords(ctx: Context) {
  for (const name of ['write', 'edit'] as const) {
    const Input = ctx.miniSlots.bind(
      (_owner: Observable<ToolViewProps>) => ({}),
      ({ tool, t }) => {
        if (tool.state === 'running') return null;
        if (tool.state !== 'finished')
          return <pre className="tool-arguments code-block">{JSON.stringify(tool.arguments, null, 2)}</pre>;
        if (name === 'write') return writeInput(tool);
        return editInput(tool, t);
      },
      'files',
    );
    ctx.miniSlots.register(
      'tool.call.toolview',
      ctx.miniSlots.factory('tool.call.card', {
        summary: ({ tool }) => fileSummary(tool),
        input: Input,
      }),
      {
        key: name,
        metadata: {
          title: {
            en: name === 'write' ? 'Write file' : 'Edit file',
            zh: name === 'write' ? '写入文件' : '编辑文件',
          },
        },
      },
    );
  }
}
