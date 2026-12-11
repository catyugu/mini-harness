import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps, PropsLocale, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import {
  Button,
  DisclosureRow,
  Field,
  FileTypeIcon,
  IconButton,
  Menu as PopupMenu,
  PanelHeader,
  Select,
} from '@mini-harness/ui-components';
import type { ChangesTarget, LineAnnotation, LineSelection, ReviewFile, ReviewProps } from './api.ts';

const keepToolbar = () => {};
const requestState = { open: 'requestOpen', closed: 'requestClosed', merged: 'requestMerged' } as const;

function Toolbar({ target, signal, label }: { target: ChangesTarget; signal: AbortSignal; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<boolean>();
  useEffect(() => {
    // Width chooses the contribution contract. CSS hiding would mount both owners.
    const observer = new ResizeObserver(([entry]) => setNarrow(entry!.contentRect.width < 480));
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={root} className="ui-actions">
      {narrow === false && (
        <Slot
          name="forge.changes.toolbar"
          signal={signal}
          owner={{ target, form: 'bar', close: keepToolbar }}
        />
      )}
      {narrow && (
        <PopupMenu
          signal={signal}
          label={label}
          trigger={(trigger) => <IconButton {...trigger} name="ellipsis" label={label} />}
        >
          {({ signal, close }) => (
            <Slot name="forge.changes.toolbar" signal={signal} owner={{ target, form: 'menu', close }} />
          )}
        </PopupMenu>
      )}
    </div>
  );
}

function matchesLine(annotation: LineAnnotation, file: ReviewFile, side: 'L' | 'R', line: number) {
  if (annotation.digest !== undefined && annotation.digest !== file.digest) return false;
  return annotation.place !== 'file' && annotation.place.side === side && annotation.place.endLine === line;
}

function Annotation({
  target,
  file,
  annotation,
}: {
  target: ChangesTarget;
  file: ReviewFile;
  annotation: LineAnnotation;
}) {
  const outdated = annotation.digest !== undefined && annotation.digest !== file.digest;
  return (
    <aside className="ui-extension-annotation" data-outdated={outdated}>
      <Slot
        name="forge.diff.line.annotation"
        entryKey={annotation.source}
        owner={{ target, path: file.path, annotation }}
      />
    </aside>
  );
}

function CommentForm({
  selection,
  target,
  addToInput,
  onSelect,
  signal,
  t,
  formatError,
}: {
  selection: LineSelection;
  target: ChangesTarget;
  addToInput: ReviewProps['addToInput'];
  onSelect: ReviewProps['onSelect'];
} & SlotViewProps<'session'> &
  PropsLocale<'extension-hosts'>) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const pending = useRef<symbol>(undefined);
  useLayoutEffect(
    () => () => {
      pending.current = undefined;
    },
    [],
  );
  function send(deliver: (body: string) => Promise<string | undefined>) {
    if (pending.current || !draft.trim() || signal.aborted) return;
    const operation = Symbol();
    pending.current = operation;
    setBusy(true);
    setFailure(undefined);
    void Promise.resolve()
      .then(() => {
        if (pending.current === operation && !signal.aborted) return deliver(draft);
      })
      .then(
        (error) => {
          if (pending.current !== operation || signal.aborted) return;
          if (error === undefined) onSelect(null);
          else setFailure(error);
        },
        (error: unknown) => {
          if (pending.current === operation && !signal.aborted) setFailure(formatError(error));
        },
      )
      .finally(() => {
        if (pending.current !== operation || signal.aborted) return;
        pending.current = undefined;
        setBusy(false);
      });
  }
  return (
    <form
      className="ui-extension-stack"
      onSubmit={(event) => {
        event.preventDefault();
        send(async (body) => {
          await addToInput(body, selection);
          return undefined;
        });
      }}
    >
      <Field
        label={t('comment')}
        description={selection.path + ':' + selection.startLine + '–' + selection.endLine}
      >
        <textarea
          name="comment"
          value={draft}
          disabled={busy}
          onChange={(event) => setDraft(event.currentTarget.value)}
        />
      </Field>
      <div className="ui-actions">
        <Button type="submit" disabled={busy || !draft.trim()}>
          {t('addToInput')}
        </Button>
        <Slot
          name="forge.diff.comment.actions"
          owner={{ target, selection, empty: !draft.trim(), busy, send }}
        />
        <Button variant="quiet" onClick={() => onSelect(null)}>
          {t('cancelComment')}
        </Button>
      </div>
      {failure && <p role="alert">{failure}</p>}
    </form>
  );
}

export function registerReview(ctx: Context) {
  const slots = ctx.miniSlots;
  const Menu = slots.factory('contextMenu.button');
  const Conversation = slots.factory('conversation.content');
  slots.register(
    'contextMenu.content',
    function ReviewFileMenu({ target, dismiss }) {
      if (target.kind !== 'review-file') return null;
      return (
        <Slot
          name="forge.changes.file.menu"
          scope={{ kind: 'session', sessionId: target.value.target.sessionId }}
          owner={{ ...target.value, dismiss }}
        />
      );
    },
    { key: 'review-file', children: { 'forge.changes.file.menu': { kind: 'list', scope: 'session' } } },
  );
  slots.register(
    'forge.review.conversation',
    function ReviewConversation({ headline, workspaceId, onWorkspaceSelected, scope, signal }) {
      return (
        <section className="ui-extension-chat">
          <h4>{headline}</h4>
          <Conversation
            workspaceId={workspaceId}
            onWorkspaceSelected={onWorkspaceSelected}
            scope={scope}
            signal={signal}
            hideChrome
            view="chat"
          />
        </section>
      );
    },
    { priority: -100 },
  );
  slots.registerFactory(
    'forge.review',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'forge.review'>>) => ({}),
      'extension-hosts',
    )(function Review(props) {
      const {
        headline,
        workspaceId,
        onWorkspaceSelected,
        source,
        files,
        annotations,
        request,
        selection,
        onSelect,
        addToInput,
        scope,
        signal,
        t,
        text,
      } = props;
      const [view, setView] = useState<'changes' | 'conversation'>('changes');
      const target: ChangesTarget = { sessionId: scope.sessionId, source };
      return (
        <section className="ui-extension-stack">
          <PanelHeader
            title={headline}
            actions={request && <Slot name="forge.change-request.card.actions" owner={request} />}
          />
          {request && (
            <p className="hint">
              {request.url} {request.headSha} {request.state && t(requestState[request.state])}
            </p>
          )}
          <Select<'changes' | 'conversation'>
            signal={signal}
            label={t('view')}
            value={view}
            onChange={setView}
            options={[
              { value: 'changes', label: t('changes') },
              { value: 'conversation', label: t('conversation') },
            ]}
          />
          {view === 'conversation' && (
            <Slot name="forge.review.conversation" owner={{ headline, workspaceId, onWorkspaceSelected }} />
          )}
          {view === 'changes' && (
            <>
              <Toolbar target={target} signal={signal} label={t('changeActions')} />
              {files.map((file) => {
                const entries = annotations[file.path] ?? [];
                const unmatched = entries.filter(
                  (annotation) =>
                    !file.lines?.some((line) => matchesLine(annotation, file, line.side, line.line)),
                );
                return (
                  <article key={file.path} className="ui-extension-stack">
                    <PanelHeader
                      title={
                        <span className="ui-list-row">
                          <FileTypeIcon path={file.path} />
                          {file.path}
                        </span>
                      }
                      description={text(file.status)}
                      actions={
                        <Menu
                          target={{ kind: 'review-file', value: { target, file } }}
                          label={t('fileActions')}
                          actions={[]}
                        />
                      }
                    />
                    <DisclosureRow title={t('changes')} open>
                      <div className="code-block ui-extension-diff">
                        {file.lines?.map((line) => (
                          <div key={line.side + line.line}>
                            <div className="ui-extension-diff-line" data-tone={line.change}>
                              <Button
                                variant="quiet"
                                aria-label={t('line', { line: line.line })}
                                onClick={() =>
                                  onSelect({
                                    path: file.path,
                                    side: line.side,
                                    startLine: line.line,
                                    endLine: line.line,
                                  })
                                }
                              >
                                {line.line}
                              </Button>
                              <code>{line.code}</code>
                            </div>
                            {entries
                              .filter((annotation) => matchesLine(annotation, file, line.side, line.line))
                              .map((annotation) => (
                                <Annotation
                                  key={annotation.source + ':' + annotation.key}
                                  target={target}
                                  file={file}
                                  annotation={annotation}
                                />
                              ))}
                          </div>
                        ))}
                      </div>
                      {unmatched.map((annotation) => (
                        <Annotation
                          key={annotation.source + ':' + annotation.key}
                          target={target}
                          file={file}
                          annotation={annotation}
                        />
                      ))}
                    </DisclosureRow>
                  </article>
                );
              })}
              {selection && (
                <CommentForm
                  key={JSON.stringify([
                    scope.sessionId,
                    source.kind,
                    source.kind === 'change' ? source.url : '',
                    selection.path,
                    selection.side,
                    selection.startLine,
                    selection.endLine,
                  ])}
                  {...props}
                  target={target}
                  selection={selection}
                  onSelect={onSelect}
                  addToInput={addToInput}
                />
              )}
            </>
          )}
        </section>
      );
    }),
    {
      scope: 'session',
      slots: {},
      children: {
        'forge.review.conversation': { kind: 'single', scope: 'session' },
        'forge.changes.toolbar': { kind: 'list', scope: 'session' },
        'forge.diff.line.annotation': { kind: 'keyed', scope: 'session' },
        'forge.diff.comment.actions': { kind: 'list', scope: 'session' },
        'forge.change-request.card.actions': { kind: 'list', scope: 'session' },
      },
    },
  );
}
