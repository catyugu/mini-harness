import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ViewMessage } from '@mini-harness/conversation/message';
import type { LiveRecord, RunTermination, InputMessage } from '@mini-harness/conversation/stream';
import { bindMarkdownNavigation, workspaceLinkIcon } from '@mini-harness/workspaces/navigation';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import { Icon, IconButton } from '@mini-harness/ui-components';
import type { StoredAttachment } from '@mini-harness/input/message';
import type { MountMarkdown, MarkdownRenderer } from '@mini-harness/ui-markdown';
import type {
  MessageFooterContext,
  MessageFooterTarget,
  RecordViewProps,
  RecordPlacement,
} from '../history-api.tsx';
import type { SlotOutlet, SlotView, SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { imageMimeType } from '@mini-harness/input/attachment';
import { FileAttachment } from './attachment-view.tsx';
import { references } from './file-references.ts';
import { notificationLabel } from './notification.ts';
import { terminalResult } from '../session-data/receipts.ts';
import { createTimeline, type TurnPart } from './timeline.ts';

interface Visit {
  workspaceId: string | undefined;
  sessionId: string;
  leafId: string | null;
  signal: AbortSignal;
}

function MessageMarkdown({
  text,
  mountMarkdown,
  assistant = false,
}: {
  text: string;
  mountMarkdown: MountMarkdown;
  assistant?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const renderer = mountMarkdown(host.current!, lifetime.signal, assistant ? workspaceLinkIcon : undefined);
    renderer.render(text);
    return () => lifetime.abort();
  }, [text, mountMarkdown, assistant]);
  return <div ref={host} className={assistant ? 'message assistant' : undefined} />;
}

function Footer({
  outlet,
  visit,
  target,
  t,
}: {
  outlet: SlotOutlet<MessageFooterContext>;
  visit: Visit;
  target: MessageFooterTarget;
  t: TranslateNS<'conversation'>;
}) {
  // A re-render with the same target value must not replace the binding that owns its signal.
  const identity = target.type === 'user-message' ? target.message : target.messages;
  const stableTarget = useMemo(() => target, [target.type, identity, target.rawText]);
  const owner = useMemo(
    () => ({ sessionId: visit.sessionId, leafId: visit.leafId, target: stableTarget }),
    [visit.sessionId, visit.leafId, stableTarget],
  );
  const message =
    target.type === 'user-message' ? target.message : target.messages.reduce((_, message) => message);
  const date = new Date(message.timestamp);
  const valid = Number.isFinite(date.getTime());
  return (
    <div className="message-footer" role="group" aria-label={t('messageActions')}>
      <time className="message-time" dateTime={valid ? date.toISOString() : undefined}>
        {valid &&
          date.toLocaleString(undefined, {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
      </time>
      <Slot outlet={outlet} owner={owner} signal={visit.signal} />
    </div>
  );
}

function RecordView({
  outlet,
  views,
  record,
  visit,
  mountMarkdown,
}: {
  outlet: SlotOutlet<RecordViewProps, RecordPlacement>;
  views: readonly SlotView<RecordViewProps, RecordPlacement>[];
  record: LiveRecord;
  visit: Visit;
  mountMarkdown: MountMarkdown;
}) {
  const exact = record.plugin + ':' + record.kind;
  const wildcard = record.plugin + ':*';
  const key = views.some((view) => view.key === exact) ? exact : wildcard;
  const available = views.some((view) => view.key === key);
  // Keep the binding stable while the record itself retains its identity.
  const owner = useMemo(() => ({ record, sessionId: visit.sessionId }), [record, visit.sessionId]);
  const content = typeof record.content === 'string' ? record.content : JSON.stringify(record.content);
  const fallback =
    record.content === undefined ? (
      <p className="hint">{record.title}</p>
    ) : (
      <details className="ui-record ui-disclosure">
        <summary>
          <Icon name="chevron" />
          <span className="ui-record-label">{record.title}</span>
        </summary>
        <div className="ui-record-body">
          <MessageMarkdown text={content} mountMarkdown={mountMarkdown} />
        </div>
      </details>
    );
  return (
    <div className="conversation-record" data-conversation-record={record.id}>
      {available ? (
        <Slot outlet={outlet} entryKey={key} owner={owner} signal={visit.signal} fallback={fallback} />
      ) : (
        fallback
      )}
    </div>
  );
}

function Termination({
  run,
  retry,
  t,
}: {
  run: RunTermination;
  retry: (() => void) | undefined;
  t: TranslateNS<'conversation'>;
}) {
  const seconds = (Date.parse(run.finishedAt ?? '') - Date.parse(run.createdAt)) / 1000;
  let title = seconds >= 1 ? t('runCancelledAfter', { seconds: Math.round(seconds) }) : t('runCancelled');
  if (run.state === 'failed') title = t('runFailed') + (run.error ? ': ' + run.error : '');
  else if (run.state === 'interrupted' || run.cancellationReason === 'interrupt') title = t('runInterrupted');
  return (
    <div className="run-termination" data-state={run.state}>
      <div className={run.state === 'failed' ? 'message error' : 'hint'}>{title}</div>
      {retry && (
        <button className="link-button" type="button" onClick={retry}>
          {t('retry')}
        </button>
      )}
    </div>
  );
}

type UserMessage = Extract<ViewMessage, { role: 'user' }>;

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
  const { miniSelection: selection, miniComposer: composer, miniSessions: sessions, miniSlots: slots } = ctx;
  const current = ctx.miniSessions.current;
  const footerOutlet = slots.declare('conversation.message-footer', 'list');
  const recordOutlet = slots.declare('conversation.record', 'keyed');
  const LiveMarkdown = slots.bind(
    (_owner: SlotViewProps) => ({ hooks: { session: current }, mountMarkdown: ctx.miniMarkdown.mount }),
    function LiveMarkdown({ useSession, mountMarkdown }) {
      const partial = useSession((value) => value?.data?.partial) ?? '';
      const partialId = useSession((value) => value?.partialId);
      const host = useRef<HTMLDivElement>(null);
      const stream = useRef<{ markdown: MarkdownRenderer; turn?: symbol; offset: number }>(null);
      useLayoutEffect(() => {
        const lifetime = new AbortController();
        const markdown = mountMarkdown(host.current!, lifetime.signal, workspaceLinkIcon);
        stream.current = { markdown, offset: 0 };
        return () => {
          lifetime.abort();
          stream.current = null;
        };
      }, [mountMarkdown]);
      useLayoutEffect(() => {
        const value = stream.current;
        if (!value || !partialId) return;
        if (value.turn !== partialId || partial.length < value.offset) {
          value.markdown.reset();
          value.turn = partialId;
          value.offset = 0;
        }
        value.markdown.append(partial.slice(value.offset));
        value.offset = partial.length;
      }, [partial, partialId, mountMarkdown]);
      return <div ref={host} className="message assistant" />;
    },
    'conversation',
  );
  const previewChanged = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const t = ctx.locale.bind('conversation');
  const report = (message: unknown) => ctx.emit('conversation/feedback', message);
  const openPath = (path: string) => {
    if (path.startsWith('/')) {
      report(t('relativeLink'));
      return;
    }
    const workspaceId = selection.selectedWorkspace;
    const preview = ctx.get('miniFilePreview');
    if (workspaceId && preview) preview.open({ kind: 'workspace', workspaceId, path });
    else report(t('previewUnavailable'));
  };
  const noImage: { data?: string; error?: unknown; pending: boolean } = { pending: false };
  const emptyImage = { getSnapshot: () => noImage, subscribe: (_listener: () => void) => () => {} };
  const StoredFile = slots.bind(
    (owner: { file: StoredAttachment; visit: Visit; signal: AbortSignal }) => {
      const { file, visit, signal } = owner;
      const resource: PreviewResource = {
        kind: 'attachment',
        sessionId: visit.sessionId,
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
      };
      return {
        hooks: {
          image: imageMimeType.test(file.mimeType)
            ? sessions.attachment(visit.sessionId, file.id, signal)
            : emptyImage,
          target: {
            getSnapshot: () => ctx.get('miniFilePreview')?.target(resource, visit.workspaceId).kind,
            subscribe: previewChanged,
          },
        },
        open: () => {
          if (!signal.aborted) ctx.get('miniFilePreview')?.open(resource, visit.workspaceId);
        },
      };
    },
    function StoredFile({ file, useImage, useTarget, open, t, formatError }) {
      const image = useImage((value) => value);
      const target = useTarget((value) => value);
      return (
        <FileAttachment
          file={file}
          data={image.data}
          error={image.error === undefined ? undefined : formatError(image.error)}
          popup={target && target !== 'tab' ? 'dialog' : undefined}
          open={target ? open : undefined}
          t={t}
        />
      );
    },
    'conversation',
  );

  slots.register(
    'conversation.history',
    slots.bind(
      (owner: SlotViewProps) => ({
        hooks: {
          session: current,
          rows: createTimeline(current, recordOutlet, owner.signal),
          selection,
          composer,
          sessions,
          recordViews: recordOutlet,
        },
        mountMarkdown: ctx.miniMarkdown.mount,
        footerOutlet,
        recordOutlet,
        StoredFile,
        openPath,
        report,
        markViewed: (id: string, result: string) => sessions.markViewed(id, result),
        retry() {
          const visit = current.signal;
          void current
            .current()
            ?.retry(composer.getSnapshot().options)
            .catch((error) => {
              if (!owner.signal.aborted && !visit.aborted) report(error);
            });
        },
        visitSignal: () => ctx.miniSessions.current.signal,
      }),
      function History({
        signal,
        useSession,
        useRows,
        mountMarkdown,
        useSelection,
        useComposer,
        useSessions,
        useRecordViews,
        footerOutlet,
        recordOutlet,
        StoredFile,
        openPath,
        report,
        markViewed,
        retry,
        visitSignal: readVisit,
        t,
        localeRevision,
      }) {
        const run = useSession((value) => value?.data?.run);
        const leafId = useSession((value) => value?.data?.leafId);
        const rows = useRows((value) => value);
        const selected = useSelection((value) => value);
        const visitSignal = readVisit();
        const sending = useComposer((value) => value.awaitingAcceptance);
        const sessions = useSessions((value) => value);
        const recordViews = useRecordViews((value) => value);
        const viewport = useRef<HTMLElement>(null);
        const messages = useRef<HTMLDivElement>(null);
        const resultEnd = useRef<HTMLSpanElement>(null);
        const result = terminalResult(run);
        const [following, setFollowing] = useState(true);
        const followedOffset = useRef<number>(undefined);
        const scroll = useCallback(() => {
          const view = viewport.current!;
          if (view.clientHeight) {
            view.scrollTop = view.scrollHeight;
            followedOffset.current = view.scrollTop;
          }
        }, []);
        const returnToBottom = useCallback(() => {
          setFollowing(true);
          scroll();
        }, [scroll]);

        useLayoutEffect(() => {
          const content = messages.current!;
          const lifetime = new AbortController();
          const own = AbortSignal.any([signal, lifetime.signal]);
          bindMarkdownNavigation(content, own, {
            selector:
              '.assistant-turn > .message.assistant.markdown a[href], ' +
              '.execution-group > .ui-record-body > .message.assistant.markdown a[href]',
            open: openPath,
            report,
            labels: { invalidLink: t('invalidLink'), anchorsUnsupported: t('anchorsUnsupported') },
          });
          return () => lifetime.abort();
        }, [signal, localeRevision]);

        useLayoutEffect(() => {
          const parent = viewport.current!;
          const resize = new ResizeObserver(() => {
            if (following) scroll();
            else if (
              parent.clientHeight &&
              parent.scrollHeight - parent.clientHeight - parent.scrollTop <= 24
            )
              returnToBottom();
          });
          resize.observe(parent);
          resize.observe(messages.current!);
          return () => resize.disconnect();
        }, [following, scroll, returnToBottom]);

        useLayoutEffect(returnToBottom, [visitSignal, returnToBottom]);
        useLayoutEffect(() => {
          if (sending) returnToBottom();
        }, [sending, returnToBottom]);

        const sessionId = selected.sessionId;
        const visit = useMemo(
          () =>
            sessionId && leafId !== undefined
              ? {
                  workspaceId: selected.workspaceId,
                  sessionId,
                  leafId,
                  signal: visitSignal,
                }
              : undefined,
          [sessionId, selected.workspaceId, leafId, visitSignal],
        );

        useLayoutEffect(() => {
          const target = resultEnd.current;
          const root = viewport.current;
          if (!target || !root || !sessionId || !result) return;
          let visible = false;
          const acknowledge = () => {
            if (
              !visible ||
              document.visibilityState !== 'visible' ||
              !root.clientHeight ||
              signal.aborted ||
              visitSignal.aborted
            )
              return;
            const bounds = target.getBoundingClientRect();
            const front = document.elementFromPoint(
              bounds.x + bounds.width / 2,
              bounds.y + bounds.height / 2,
            );
            if (front && target.contains(front)) markViewed(sessionId, result);
          };
          const observer = new IntersectionObserver(
            ([entry]) => {
              visible = Boolean(entry?.isIntersecting);
              acknowledge();
            },
            { root },
          );
          observer.observe(target);
          document.addEventListener('visibilitychange', acknowledge);
          document.addEventListener('close', acknowledge, true);
          document.addEventListener('toggle', acknowledge, true);
          return () => {
            observer.disconnect();
            document.removeEventListener('visibilitychange', acknowledge);
            document.removeEventListener('close', acknowledge, true);
            document.removeEventListener('toggle', acknowledge, true);
          };
        }, [sessionId, result, signal, visitSignal]);

        function userMessage(message: UserMessage | InputMessage, visit: Visit) {
          const text = message.text;
          const notification = notificationLabel(message.origin, t);
          const attachments = message.attachments;
          const body = (
            <article className={notification ? 'async-message-body' : 'message user'}>
              {attachments.length > 0 && (
                <div className="message-attachments" role="group" aria-label={t('attachments')}>
                  {attachments.map((file, index) => (
                    <StoredFile key={file.id + ':' + index} file={file} visit={visit} signal={visit.signal} />
                  ))}
                </div>
              )}
              {text &&
                (notification ? (
                  <MessageMarkdown text={text} mountMarkdown={mountMarkdown} />
                ) : (
                  <UserText text={text} open={openPath} />
                ))}
            </article>
          );
          if (notification) {
            const sender = message.origin.senderSessionId;
            const title = sender ? sessions.find((item) => item.id === sender)?.title : undefined;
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
          let footer;
          if (message.type === 'message') {
            footer = (
              <Footer
                outlet={footerOutlet}
                t={t}
                visit={visit}
                target={{ type: 'user-message', message, rawText: text }}
              />
            );
          } else if (message.state === 'failed') {
            footer = (
              <span className="status error" role="status">
                {message.reason ?? t('deliveryFailed')}
              </span>
            );
          }
          return (
            <div className="message-row user">
              {body}
              {footer}
            </div>
          );
        }

        function renderRows(visit: Visit) {
          const part = (entry: TurnPart) => {
            if (entry.type === 'record')
              return (
                <RecordView
                  key={'record:' + entry.id}
                  outlet={recordOutlet}
                  views={recordViews}
                  record={entry}
                  visit={visit}
                  mountMarkdown={mountMarkdown}
                />
              );
            if (entry.type === 'text')
              return (
                <MessageMarkdown
                  key={'text:' + entry.id}
                  text={entry.text}
                  mountMarkdown={mountMarkdown}
                  assistant
                />
              );
            return <LiveMarkdown key="partial" signal={visit.signal} />;
          };
          return rows.map((row) => {
            let key = row.type + ':' + row.id;
            if (row.type === 'input') key = 'user:' + row.id;
            else if (row.type === 'message' && row.messageId) key = 'user:' + row.messageId;
            switch (row.type) {
              case 'record':
                return (
                  <RecordView
                    key={key}
                    outlet={recordOutlet}
                    views={recordViews}
                    record={row}
                    visit={visit}
                    mountMarkdown={mountMarkdown}
                  />
                );
              case 'termination':
                return (
                  <Termination
                    key={key}
                    run={row}
                    t={t}
                    retry={
                      run?.id === row.id && run.retryable
                        ? () => {
                            if (!signal.aborted) void retry();
                          }
                        : undefined
                    }
                  />
                );
              case 'input':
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
                          <span className="ui-record-label">{t('executionDetails')}</span>
                        </summary>
                        <div className="ui-record-body">{execution.map(part)}</div>
                      </details>
                    )}
                    {reply.map(part)}
                    {messages && (
                      <Footer
                        outlet={footerOutlet}
                        t={t}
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
          <>
            <section
              id="messages"
              className="messages"
              aria-label={t('messages')}
              ref={viewport}
              onScroll={({ currentTarget: node }) => {
                if (following && node.scrollTop === followedOffset.current) return;
                if (node.clientHeight)
                  setFollowing(node.scrollHeight - node.clientHeight - node.scrollTop <= 24);
              }}
            >
              <div className="message-list ui-content-width" ref={messages}>
                {visit && (
                  <Fragment key={visit.sessionId}>
                    {renderRows(visit)}
                    {result && (
                      <span ref={resultEnd} className="conversation-result-receipt" aria-hidden="true" />
                    )}
                  </Fragment>
                )}
              </div>
            </section>
            {!following && (
              <IconButton
                className="conversation-to-bottom"
                name="chevron"
                label={t('toBottom')}
                onClick={returnToBottom}
              />
            )}
          </>
        );
      },
      'conversation',
    ),
    { key: 'history', children: ['conversation.record', 'conversation.message-footer'] },
  );
}
