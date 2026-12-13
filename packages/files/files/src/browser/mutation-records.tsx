import css from './style.module.css';
import { ToolCard, toolView, type ToolView } from '@mini-harness/ui-tool';
import type { SlotComponentPropsOf, PropsLocale, TranslateNS } from '@mini-harness/ui-slots';
import { CodeBlock, DiffBlock, FileTypeIcon, PathLabel, type DiffPart } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';

function recordedArgs(args: unknown) {
  return args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
}

function FileSummary({ tool }: { tool: ToolView }) {
  const { path, pattern, glob, offset, limit } = recordedArgs(tool.arguments);
  if (tool.name === 'grep' || tool.name === 'find')
    return [pattern, path, glob]
      .filter((value): value is string => typeof value === 'string' && Boolean(value))
      .map((value) => value.replace(/\s+/g, ' ').trim())
      .join(' · ');
  const range =
    tool.name === 'read'
      ? [typeof offset === 'number' ? 'L' + offset : '', typeof limit === 'number' ? '+' + limit : '']
          .filter(Boolean)
          .join(' ')
      : '';
  if (typeof path !== 'string') return null;
  return (
    <span className={css['mutation-path']!}>
      <FileTypeIcon path={path} kind={tool.name === 'ls' ? 'folder' : 'file'} />
      <PathLabel path={path.replace(/\s+/g, ' ')} />
      {range && <span>{range}</span>}
    </span>
  );
}

function writeInput({ arguments: args }: ToolView) {
  const { content } = recordedArgs(args);
  if (typeof content !== 'string') return;
  return <CodeBlock code={content} />;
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
  const slots = ctx.miniSlots;
  function View(props: SlotComponentPropsOf<'conversation.tool-view'> & PropsLocale<'files'>) {
    const tool = toolView(props);
    let input;
    if (tool.name === 'write' || tool.name === 'edit') {
      if (tool.state === 'running') input = null;
      else if (tool.state === 'finished')
        input = tool.name === 'write' ? writeInput(tool) : editInput(tool, props.t);
    }
    return <ToolCard {...props} preview={<FileSummary tool={tool} />} input={input} />;
  }
  for (const key of ['read', 'read_image', 'write', 'edit', 'ls', 'find', 'grep'])
    slots.inject('conversation.tool-view', () =>
      slots.register({ name: 'conversation.tool-view', key, locale: 'files' }, View),
    );
}
