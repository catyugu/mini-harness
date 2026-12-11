import type { Context } from 'mini-harness/cordis';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { FactoryViewProps, SlotProps, SlotView } from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { FileTypeIcon } from '@mini-harness/ui-components';
import type { UserTextNode, UserTextRule } from '../history-api.tsx';
import { references } from './file-references.ts';

function literal(source: string, start: number, end: number): UserTextNode<'text'> {
  return { id: 'text', start, end, data: { text: source.slice(start, end) } };
}

function valid(node: UserTextNode, from: number, length: number) {
  return (
    Number.isInteger(node.start) &&
    Number.isInteger(node.end) &&
    node.start >= from &&
    node.end > node.start &&
    node.end <= length
  );
}

function documentNodes(
  source: string,
  controlled: readonly UserTextNode[] | undefined,
  entries: readonly SlotView<SlotProps<'conversation.user.text.node'>, UserTextRule>[],
): readonly UserTextNode[] {
  const nodes: UserTextNode[] = [];
  let from = 0;
  if (controlled) {
    for (const node of controlled) {
      if (!valid(node, from, source.length)) return [literal(source, 0, source.length)];
      if (node.start > from) nodes.push(literal(source, from, node.start));
      nodes.push(node);
      from = node.end;
    }
  } else {
    const rules = [...entries].sort(
      (a, b) => b.priority - a.priority || a.identity.localeCompare(b.identity),
    );
    try {
      while (from < source.length) {
        let next: UserTextNode | undefined;
        for (const entry of rules) {
          const node = entry.metadata.match?.(source, from);
          if (!node) continue;
          if (node.id !== entry.key || !valid(node, from, source.length))
            return [literal(source, 0, source.length)];
          if (!next || node.start < next.start) next = node;
        }
        if (!next) break;
        if (next.start > from) nodes.push(literal(source, from, next.start));
        nodes.push(next);
        from = next.end;
      }
    } catch {
      return [literal(source, 0, source.length)];
    }
  }
  if (from < source.length) nodes.push(literal(source, from, source.length));
  return nodes;
}

export function registerUserText(
  ctx: Context,
  openPath: (sessionId: string, workspaceId: string | undefined, path: string) => void,
) {
  const slots = ctx.miniSlots;
  slots.registerFactory(
    'conversation.user.text',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.user.text'>>) => ({
        hooks: { rules: slots.outlet('conversation.user.text.node') },
      }),
      'conversation',
    )(function UserText({ source, workspaceId, nodes, interactive = false, ellipsis = false, useRules }) {
      const entries = useRules((value) => value);
      return (
        <span className={ellipsis ? 'user-text ui-truncate' : 'user-text'}>
          {documentNodes(source, nodes, entries).map((node) => (
            <Slot
              key={node.start + ':' + node.id}
              name="conversation.user.text.node"
              entryKey={node.id}
              owner={{ ...node, raw: source.slice(node.start, node.end), workspaceId, interactive }}
              fallback={source.slice(node.start, node.end)}
            />
          ))}
        </span>
      );
    }),
    {
      scope: 'session',
      slots: {},
      children: { 'conversation.user.text.node': { kind: 'keyed', scope: 'session' } },
    },
  );
  slots.register(
    'conversation.user.text.node',
    function TextNode({ raw }) {
      return <>{raw}</>;
    },
    { key: 'text', metadata: {} },
  );
  slots.register(
    'conversation.user.text.node',
    slots.bind(
      (owner: Observable<SlotProps<'conversation.user.text.node', 'file'>>) => ({
        open() {
          const { data, workspaceId, scope, interactive, signal } = owner.getSnapshot();
          if (interactive && !signal.aborted) openPath(scope.sessionId, workspaceId, data.path);
        },
      }),
      'conversation',
    )(function FileNode({ data, interactive, open }) {
      const path = data.path;
      if (!interactive)
        return (
          <span className="file-reference" title={path}>
            <FileTypeIcon path={path} />
            {path}
          </span>
        );
      return (
        <button
          type="button"
          className="file-reference"
          title={path}
          onMouseDown={(event) => event.preventDefault()}
          onClick={open}
        >
          <FileTypeIcon path={path} />
          {path}
        </button>
      );
    }),
    {
      key: 'file',
      metadata: {
        match(source, from) {
          const reference = references(source).find((value) => value.start >= from);
          if (!reference) return;
          return { id: 'file', start: reference.start, end: reference.end, data: { path: reference.path } };
        },
      },
    },
  );
}
