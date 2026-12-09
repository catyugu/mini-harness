import { ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ViewMessage } from '@mini-harness/conversation-execution/message';
import type { LiveRecord, RunTermination } from '@mini-harness/conversation-execution/stream';
import {
  bindMarkdownNavigation,
  workspaceLinkIcon,
} from '@mini-harness/ui-workspaces/browser/file-navigation';
import type { FilePreviewPort, PreviewResource } from '@mini-harness/ui-workspaces/browser/file-preview';
import { Icon } from '@mini-harness/ui-components';
import type { StoredAttachment } from '@mini-harness/input/message-types';
import { createStreamingMarkdown, renderMarkdown } from '@mini-harness/ui-markdown';
import type {
  MessageContributions,
  MessageFooterContext,
  MessageFooterContribution,
  MessageFooterTarget,
} from '../history-api.tsx';
import type { RunProjection } from '../run-projection-api.ts';
import type { SessionsData } from '../session-data/api.ts';
import { FileAttachment } from './attachment-view.tsx';
import { references } from './file-references.ts';
import { notificationLabel } from './notification.ts';
import { groupHistory, type TurnPart } from './timeline.ts';

interface Visit {
  workspaceId: string | undefined;
  sessionId: string;
  leafId: string | null;
  signal: AbortSignal;
}

function MessageMarkdown({ text, assistant = false }: { text: string; assistant?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    renderMarkdown(host.current!, text, assistant ? workspaceLinkIcon : undefined);
  }, [text, assistant]);
  return <div ref={host} className={assistant ? 'message assistant' : undefined} />;
}

function LiveMarkdown({ runs, signal }: { runs: RunProjection; signal: AbortSignal }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const markdown = createStreamingMarkdown(host.current!, workspaceLinkIcon);
    let turn: symbol | undefined;
    let offset = 0;
    let frame: number | undefined;
    function schedule() {
      if (frame !== undefined || signal.aborted) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const { partial, partialId } = runs.get();
        if (partialId !== turn) {
          markdown.reset();
          turn = partialId;
          offset = 0;
        }
        if (!partial) return;
        markdown.append(partial.slice(offset));
        offset = partial.length;
      });
    }
    const unsubscribe = runs.subscribe(['partial', 'partialId'], schedule, signal);
    schedule();
    return () => {
      unsubscribe();
      if (frame !== undefined) cancelAnimationFrame(frame);
      markdown.reset();
    };
  }, [runs, signal]);
  return <div ref={host} className="message assistant" />;
}

function FooterControl({
  item,
  context,
}: {
  item: MessageFooterContribution;
  context: MessageFooterContext;
}) {
  const { View, signal: registered } = item;
  const signal = useMemo(() => AbortSignal.any([registered, context.signal]), [registered, context.signal]);
  const data = { ...context, signal };
  return <View {...data} />;
}

function Footer({
  extensions,
  visit,
  target,
}: {
  extensions: MessageContributions;
  visit: Visit;
  target: MessageFooterTarget;
}) {
  const items = useSyncExternalStore(extensions.subscribe, extensions.footerItems);
  const date = new Date(
    target.type === 'user-message' ? target.message.timestamp : target.messages.at(-1)!.timestamp,
  );
  const valid = Number.isFinite(date.getTime());
  const context = { ...visit, target };
  return (
    <div className="message-footer" role="group" aria-label="Message actions">
      <time className="message-time" dateTime={valid ? date.toISOString() : undefined}>
        {valid &&
          date.toLocaleString(undefined, {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
      </time>
      {items.map((item) => (
        <ViewBoundary key={item.instance}>
          <FooterControl item={item} context={context} />
        </ViewBoundary>
      ))}
    </div>
  );
}

function RecordView({
  extensions,
  record,
  visit,
}: {
  extensions: MessageContributions;
  record: LiveRecord;
  visit: Visit;
}) {
  const renderer = useSyncExternalStore(extensions.subscribe, () =>
    extensions.recordRenderer(record.plugin, record.kind),
  );
  const signal = useMemo(
    () => (renderer ? AbortSignal.any([renderer.signal, visit.signal]) : visit.signal),
    [renderer, visit.signal],
  );
  const fallback =
    record.kind === 'event' ? (
      <details className="ui-record ui-disclosure">
        <summary>
          <Icon name="chevron" />
          <span className="ui-record-label">{record.title}</span>
        </summary>
        <div className="ui-record-body">
          <MessageMarkdown text={String(record.content ?? '')} />
        </div>
      </details>
    ) : (
      <p className="hint">{record.title}</p>
    );
  return (
    <div className="conversation-record" data-conversation-record={record.id}>
      {renderer ? (
        <ViewBoundary key={renderer.id} fallback={fallback}>
          <renderer.View record={record} sessionId={visit.sessionId} signal={signal} />
        </ViewBoundary>
      ) : (
        fallback
      )}
    </div>
  );
}

function Termination({ run, retry }: { run: RunTermination; retry: (() => void) | undefined }) {
  const seconds = (Date.parse(run.finishedAt ?? '') - Date.parse(run.createdAt)) / 1000;
  let title = 'Run cancelled' + (seconds >= 1 ? ' after ' + Math.round(seconds) + ' s' : '');
  if (run.state === 'failed') title = 'Run failed' + (run.error ? ': ' + run.error : '');
  else if (run.state === 'interrupted' || run.error === 'Interrupted by a new message')
    title = 'Run interrupted';
  return (
    <div className="run-termination" data-state={run.state}>
      <div className={run.state === 'failed' ? 'message error' : 'hint'}>{title}</div>
      {retry && (
        <button className="link-button" type="button" onClick={retry}>
          Retry
        </button>
      )}
    </div>
  );
}

type UserMessage = Extract<ViewMessage, { role: 'user' }>;

function StoredFile({
  readAttachment,
  file,
  visit,
  preview,
}: {
  readAttachment: SessionsData['readAttachment'];
  file: StoredAttachment;
  visit: Visit;
  preview: FilePreviewPort | undefined;
}) {
  const { sessionId, workspaceId, signal } = visit;
  const resource: PreviewResource = {
    kind: 'attachment',
    sessionId,
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
  };
  const readData = useCallback(
    (own: AbortSignal) => readAttachment(sessionId, file.id, own),
    [readAttachment, sessionId, file.id],
  );
  return (
    <FileAttachment
      file={file}
      signal={signal}
      readData={readData}
      popup={preview?.target(resource, workspaceId).kind === 'tab' ? undefined : 'dialog'}
      open={
        preview
          ? () => {
              if (!signal.aborted) preview.open(resource, workspaceId);
            }
          : undefined
      }
    />
  );
}

function UserText({ text, open }: { text: string; open(path: string): void }) {
  let offset = 0;
  const links = references(text).map(({ start, end, path }) => {
    const before = text.slice(offset, start);
    offset = end;
    return (
      <Fragment key={start}>
        {before}
        <button
          type="button"
          className="file-reference"
          title={path}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => open(path)}
        >
          {path}
        </button>
      </Fragment>
    );
  });
  return (
    <div className="user-text">
      {links}
      {text.slice(offset)}
    </div>
  );
}

export function registerHistory(ctx: Context) {
  const {
    miniSelection: selection,
    miniRunProjection: runs,
    miniComposer: composer,
    miniMessages: extensions,
    miniSessions: sessions,
  } = ctx;
  const subscribeHistory = (listener: () => void) => runs.subscribe(['history', 'run', 'records'], listener);
  const subscribePartial = (listener: () => void) => runs.subscribe(['partial'], listener);
  const hasPartial = () => Boolean(runs.get().partial);
  const subscribeSelection = (listener: () => void) => ctx.on('selection/changed', listener);
  const readVisit = () => selection.signal;
  const readSending = () => composer.draft().awaitingAcceptance;
  const subscribePreview = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const openPath = (path: string) => {
    const workspaceId = selection.selectedWorkspace;
    if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path });
  };

  ctx.miniSlots.register(
    'conversation.history',
    function History({ signal }) {
      const { history, run, records } = useSyncExternalStore(subscribeHistory, runs.get);
      const partial = useSyncExternalStore(subscribePartial, hasPartial);
      const timeline = history?.timeline;
      const rows = useMemo(
        () => (timeline ? groupHistory(timeline, run?.id, partial, records) : []),
        [timeline, run?.id, partial, records],
      );
      const visitSignal = useSyncExternalStore(subscribeSelection, readVisit);
      const visitLifetime = useMemo(() => AbortSignal.any([signal, visitSignal]), [signal, visitSignal]);
      const sending = useSyncExternalStore(composer.subscribe, readSending);
      const preview = useSyncExternalStore(subscribePreview, () => ctx.get('miniFilePreview'));
      const viewport = useRef<HTMLElement>(null);
      const messages = useRef<HTMLDivElement>(null);
      const following = useRef(true);
      const followedOffset = useRef<number>(undefined);
      const scroll = useCallback(() => {
        const view = viewport.current;
        if (following.current && view?.clientHeight) {
          view.scrollTop = view.scrollHeight;
          followedOffset.current = view.scrollTop;
        }
      }, []);

      useLayoutEffect(() => {
        const parent = viewport.current!;
        const content = messages.current!;
        const lifetime = new AbortController();
        const own = AbortSignal.any([signal, lifetime.signal]);
        bindMarkdownNavigation(content, own, {
          selector:
            '.assistant-turn > .message.assistant.markdown a[href], ' +
            '.execution-group > .ui-record-body > .message.assistant.markdown a[href]',
          open(path) {
            if (path.startsWith('/')) {
              ctx.emit('conversation/feedback', 'Use a workspace-relative file link.');
              return;
            }
            if (selection.selectedWorkspace && ctx.get('miniFilePreview')) openPath(path);
            else ctx.emit('conversation/feedback', 'Workspace file preview is unavailable.');
          },
          report: (message) => ctx.emit('conversation/feedback', message),
        });
        const resize = new ResizeObserver(scroll);
        resize.observe(parent);
        resize.observe(content);
        return () => {
          lifetime.abort();
          resize.disconnect();
        };
      }, [signal, scroll]);

      useLayoutEffect(() => {
        following.current = true;
        scroll();
      }, [visitSignal, scroll]);
      useLayoutEffect(() => {
        if (sending) {
          following.current = true;
          scroll();
        }
      }, [sending, scroll]);

      const sessionId = selection.activeConversation;
      const visit =
        sessionId && history
          ? {
              workspaceId: selection.selectedWorkspace,
              sessionId,
              leafId: history.leafId,
              signal: visitLifetime,
            }
          : undefined;

      function userMessage(message: UserMessage, visit: Visit) {
        const text = message.text;
        const notification = notificationLabel(message.origin);
        const attachments = message.attachments;
        const body = (
          <article className={notification ? 'async-message-body' : 'message user'}>
            {attachments.length > 0 && (
              <div className="message-attachments" role="group" aria-label="Attachments">
                {attachments.map((file, index) => (
                  <StoredFile
                    key={file.id + ':' + index}
                    readAttachment={sessions.readAttachment}
                    file={file}
                    visit={visit}
                    preview={preview}
                  />
                ))}
              </div>
            )}
            {text &&
              (notification ? <MessageMarkdown text={text} /> : <UserText text={text} open={openPath} />)}
          </article>
        );
        if (notification) {
          const sender = message.origin.senderSessionId;
          const title = sender ? sessions.find(sender)?.title : undefined;
          return (
            <details className="async-message ui-record ui-disclosure">
              <summary>
                <Icon name="chevron" />
                <span className="ui-record-label">
                  {notification}
                  {title && ' · ' + title}
                </span>
              </summary>
              {body}
            </details>
          );
        }
        return (
          <div className="message-row user">
            {body}
            <Footer
              extensions={extensions}
              visit={visit}
              target={{ type: 'user-message', message, rawText: text }}
            />
          </div>
        );
      }

      function renderRows(visit: Visit) {
        const part = (entry: TurnPart) => {
          if (entry.type === 'record')
            return (
              <RecordView key={'record:' + entry.id} extensions={extensions} record={entry} visit={visit} />
            );
          if (entry.type === 'text')
            return <MessageMarkdown key={'text:' + entry.id} text={entry.text} assistant />;
          return <LiveMarkdown key="partial" runs={runs} signal={visit.signal} />;
        };
        return rows.map((row) => {
          const key = row.type + ':' + row.id;
          switch (row.type) {
            case 'record':
              return <RecordView key={key} extensions={extensions} record={row} visit={visit} />;
            case 'termination':
              return (
                <Termination
                  key={key}
                  run={row}
                  retry={
                    run?.id === row.id && run.retryable
                      ? () => {
                          if (!signal.aborted) void composer.retry();
                        }
                      : undefined
                  }
                />
              );
            case 'message':
              return <Fragment key={key}>{userMessage(row, visit)}</Fragment>;
            case 'turn': {
              const { execution, reply, messages } = row;
              return (
                <div key={key} className="message-row assistant assistant-turn">
                  {execution.length > 0 && (
                    <details className="ui-record ui-disclosure execution-group" open>
                      <summary>
                        <Icon name="chevron" />
                        <span className="ui-record-label">Execution details</span>
                      </summary>
                      <div className="ui-record-body">{execution.map(part)}</div>
                    </details>
                  )}
                  {reply.map(part)}
                  {messages && (
                    <Footer
                      extensions={extensions}
                      visit={visit}
                      target={{
                        type: 'assistant-turn',
                        messages,
                        rawText: [...execution, ...reply]
                          .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                          .join('\n\n'),
                      }}
                    />
                  )}
                </div>
              );
            }
          }
        });
      }

      return (
        <section
          id="messages"
          className="messages"
          aria-label="Messages"
          ref={viewport}
          onScroll={({ currentTarget: node }) => {
            if (following.current && node.scrollTop === followedOffset.current) return;
            if (node.clientHeight)
              following.current = node.scrollHeight - node.clientHeight - node.scrollTop < 8;
          }}
        >
          <div className="message-list ui-content-width" ref={messages}>
            {visit && <Fragment key={visit.sessionId}>{renderRows(visit)}</Fragment>}
          </div>
        </section>
      );
    },
    { key: 'history' },
  );
}
