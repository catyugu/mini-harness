import { Fragment, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ViewAttachment, ViewMessage } from '@mini-harness/conversation-execution/message';
import type { LiveRecord, RunTermination } from '@mini-harness/conversation-execution/stream';
import { bindMarkdownNavigation, workspaceLinkIcon } from '@mini-harness/file-preview/browser/navigation';
import { attachmentPlacement, type PreviewResource } from '@mini-harness/file-preview/browser/api';
import { imageMimeType } from '@mini-harness/input/attachment';
import { Icon } from '@mini-harness/ui-components';
import { createStreamingMarkdown, renderMarkdown } from '@mini-harness/ui-markdown';
import type {
  MessageContributions,
  MessageFooterContext,
  MessageFooterItem,
  MessageFooterTarget,
} from '../history-api.ts';
import type { RunProjection } from '../run-projection-api.ts';
import { attachmentCardLabel } from './attachment-card.ts';
import { references } from './file-references.ts';
import { notificationLabel } from './notification.ts';
import { groupHistory, splitTurn, textOf } from './timeline.ts';

interface Visit {
  workspaceId?: string;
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

function LiveMarkdown({
  runs,
  signal,
  follow,
}: {
  runs: RunProjection;
  signal: AbortSignal;
  follow(): void;
}) {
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
        follow();
      });
    }
    const unsubscribe = runs.subscribe(['partial', 'partialId'], schedule, signal);
    schedule();
    return () => {
      unsubscribe();
      if (frame !== undefined) cancelAnimationFrame(frame);
      markdown.reset();
    };
  }, [runs, signal, follow]);
  return <div ref={host} className="message assistant" />;
}

function FooterControl({ item, context }: { item: MessageFooterItem; context: MessageFooterContext }) {
  const host = useRef<HTMLSpanElement>(null);
  const current = useRef(context);
  useLayoutEffect(() => {
    current.current = context;
  }, [context]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([context.signal, controller.signal]);
    const at = host.current!;
    try {
      at.append(
        item.render({
          sessionId: context.sessionId,
          get leafId() {
            return current.current.leafId;
          },
          get target() {
            return current.current.target;
          },
          signal,
        }),
      );
    } catch (error) {
      controller.abort();
      console.error('Conversation extension failed', error);
    }
    return () => {
      controller.abort();
      at.replaceChildren();
    };
  }, [item, context.sessionId, context.signal]);
  return <span ref={host} className="slot-portal" />;
}

function Footer({
  items,
  visit,
  target,
  timestamp,
}: {
  items: readonly MessageFooterItem[];
  visit: Visit;
  target: MessageFooterTarget;
  timestamp: number;
}) {
  const date = new Date(timestamp);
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
      {items.map((item) => {
        try {
          return item.visible(context) && <FooterControl key={item.id} item={item} context={context} />;
        } catch (error) {
          console.error('Conversation extension failed', error);
          return null;
        }
      })}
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
  const renderer = extensions.recordRenderer(record.plugin, record.kind);
  const ref = useRef<HTMLDivElement>(null);
  const current = useRef(record);
  const mounted = useRef<ReturnType<MessageContributions['renderRecord']>>(undefined);
  const [rendered, setRendered] = useState(false);
  useLayoutEffect(() => {
    current.current = record;
    mounted.current?.update(record);
  }, [record]);
  useLayoutEffect(() => {
    const host = ref.current!;
    const lifetime = new AbortController();
    const signal = AbortSignal.any([visit.signal, lifetime.signal]);
    const shown = extensions.renderRecord(renderer, current.current, { sessionId: visit.sessionId, signal });
    if (shown) host.append(shown.node);
    mounted.current = shown;
    setRendered(Boolean(shown));
    return () => {
      lifetime.abort();
      shown?.node.remove();
      mounted.current = undefined;
    };
  }, [extensions, renderer, visit.sessionId, visit.signal]);
  return (
    <div className="conversation-record" data-conversation-record={record.id}>
      <div ref={ref} className="slot-portal" />
      {!rendered && <p className="hint">{record.title}</p>}
    </div>
  );
}

function Termination({ run, retry }: { run: RunTermination; retry?: () => void }) {
  const seconds = (Date.parse(run.finishedAt ?? '') - Date.parse(run.createdAt)) / 1000;
  const title =
    run.state === 'failed'
      ? 'Run failed' + (run.error ? ': ' + run.error : '')
      : run.state === 'interrupted' || run.error === 'Interrupted by a new message'
        ? 'Run interrupted'
        : 'Run cancelled' + (seconds >= 1 ? ' after ' + Math.round(seconds) + ' s' : '');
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

function FileAttachment({ file, open }: { file: ViewAttachment; open?: () => void }) {
  const label = 'Preview ' + file.name;
  const popup = attachmentPlacement(file.name, file.mimeType) === 'dialog' ? 'dialog' : undefined;
  if (file.data && imageMimeType.test(file.mimeType)) {
    const image = <img alt={file.name} src={'data:' + file.mimeType + ';base64,' + file.data} />;
    return open ? (
      <button
        type="button"
        className="message-image-trigger"
        title={file.name}
        aria-label={label}
        aria-haspopup={popup}
        onClick={open}
      >
        {image}
      </button>
    ) : (
      image
    );
  }
  const { pdf, detail } = attachmentCardLabel(file);
  const contents = (
    <>
      <span className={pdf ? 'file-card-icon pdf' : 'file-card-icon'} aria-hidden="true">
        {pdf ? 'PDF' : <Icon name="file" />}
      </span>
      <span className="file-card-meta">
        <strong title={file.name}>{file.name}</strong>
        <small>{detail}</small>
      </span>
    </>
  );
  return open ? (
    <button type="button" className="file-card" aria-label={label} aria-haspopup={popup} onClick={open}>
      {contents}
    </button>
  ) : (
    <div className="file-card">{contents}</div>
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
  const openPath = (path: string) => {
    const workspaceId = selection.selectedWorkspace;
    if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
  };

  ctx.miniSlots.registerView(
    'conversation.history',
    function History({ signal }) {
      const { history, run, records } = useSyncExternalStore(subscribeHistory, runs.get);
      const partial = useSyncExternalStore(subscribePartial, hasPartial);
      const visitSignal = useSyncExternalStore(subscribeSelection, readVisit);
      useSyncExternalStore(extensions.subscribe, extensions.getRevision);
      const viewport = useRef<HTMLElement>(null);
      const messages = useRef<HTMLDivElement>(null);
      const following = useRef(true);
      const followedOffset = useRef<number>(undefined);
      function scrollToEnd() {
        const view = viewport.current;
        if (following.current && view?.clientHeight) {
          view.scrollTop = view.scrollHeight;
          followedOffset.current = view.scrollTop;
        }
      }
      const scroll = useRef(scrollToEnd).current;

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
        let sending = composer.draft().awaitingAcceptance;
        const unsubscribe = composer.subscribe(() => {
          const next = composer.draft().awaitingAcceptance;
          if (!sending && next) {
            following.current = true;
            scroll();
          }
          sending = next;
        });
        return () => {
          lifetime.abort();
          unsubscribe();
          resize.disconnect();
        };
      }, [signal, scroll]);

      useLayoutEffect(() => {
        following.current = true;
        scroll();
      }, [visitSignal, scroll]);
      useLayoutEffect(scroll, [history, partial, records, scroll]);

      const sessionId = selection.activeConversation;
      const visit =
        sessionId && history
          ? {
              workspaceId: selection.selectedWorkspace,
              sessionId,
              leafId: history.leafId,
              signal: visitSignal,
            }
          : undefined;
      const items = extensions.footerItems();

      function openAttachment(message: UserMessage, file: ViewAttachment, index: number, visit: Visit) {
        const workspaceId = visit.workspaceId;
        if (!workspaceId || !ctx.get('miniFilePreview')) return;
        const { id, data, name, mimeType } = file;
        const resource: PreviewResource | undefined = id
          ? { kind: 'attachment', workspaceId, sessionId: visit.sessionId, id, name, mimeType }
          : data
            ? {
                kind: 'memory',
                workspaceId,
                key: message.id + ':' + index,
                data,
                name,
                mimeType,
                signal: visit.signal,
              }
            : undefined;
        if (!resource) return;
        return () => {
          if (!visit.signal.aborted && !signal.aborted)
            ctx.get('miniFilePreview')?.open(resource, attachmentPlacement(name, mimeType));
        };
      }
      function userMessage(message: UserMessage, visit: Visit) {
        const text = textOf(message.content);
        const notification = notificationLabel(message.origin);
        const attachments = message.attachments;
        const body = (
          <article className={notification ? 'async-message-body' : 'message user'}>
            {attachments.length > 0 && (
              <div className="message-attachments" role="group" aria-label="Attachments">
                {attachments.map((file, index) => (
                  <FileAttachment
                    key={file.id ?? index}
                    file={file}
                    open={openAttachment(message, file, index, visit)}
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
              items={items}
              visit={visit}
              target={{ type: 'user-message', message, rawText: text }}
              timestamp={message.timestamp}
            />
          </div>
        );
      }

      function renderRows(visit: Visit) {
        type Turn = Extract<ReturnType<typeof groupHistory>[number], { type: 'turn' }>;
        const part = (entry: Turn['parts'][number]) => {
          if (entry.type === 'record')
            return (
              <RecordView key={'record:' + entry.id} extensions={extensions} record={entry} visit={visit} />
            );
          if (entry.type === 'text')
            return <MessageMarkdown key={'text:' + entry.id} text={entry.text} assistant />;
          return <LiveMarkdown key="partial" runs={runs} signal={signal} follow={scroll} />;
        };
        return groupHistory(history!.timeline, run?.id, partial, records).map((row) => {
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
              const { execution, reply } = splitTurn(row.parts);
              return (
                <div key={key} className="message-row assistant assistant-turn">
                  {execution.length > 0 && (
                    <details className="ui-record ui-disclosure execution-group">
                      <summary>
                        <Icon name="chevron" />
                        <span className="ui-record-label">Execution details</span>
                      </summary>
                      <div className="ui-record-body">{execution.map(part)}</div>
                    </details>
                  )}
                  {reply.map(part)}
                  {row.target && (
                    <Footer
                      items={items}
                      visit={visit}
                      target={row.target}
                      timestamp={row.target.messages.at(-1)!.timestamp}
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
