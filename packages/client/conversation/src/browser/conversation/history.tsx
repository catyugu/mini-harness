import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { RunTermination } from '@mini-harness/conversation/stream';
import { bindMarkdownNavigation, workspaceLinkIcon } from '@mini-harness/workspaces/navigation';
import { DisclosureRow, IconButton } from '@mini-harness/ui-components';
import type { MarkdownFenceProps } from '@mini-harness/ui-markdown';
import type { HistoryVisit, HistoryNode, RecordViewProps, MessageFooterTarget } from '../history-api.tsx';
import type {
  FactoryViewProps,
  SlotProps,
  SlotViewProps,
  TranslateNS,
} from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { registerUserText } from './user-text.tsx';
import { registerMessageImages } from './gallery.tsx';
import { useTextInteraction } from './text-interaction.ts';
import { notificationLabel } from './notification.ts';
import { terminalResult } from '../session-data/receipts.ts';
import { createTimeline, recordView, recordCommand, type TurnPart, type HistoryRow } from './timeline.ts';

// Preserve the row/prop correlation while dispatching the native discriminated union.
function nodeRow(
  row: HistoryRow,
): { [K in HistoryRow['type']]: Pick<HistoryNode<K>, 'row'> }[HistoryRow['type']] {
  if (row.type === 'message') return { row };
  if (row.type === 'input') return { row };
  if (row.type === 'record') return { row };
  if (row.type === 'termination') return { row };
  return { row };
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

export function registerHistory(ctx: Context) {
  const { miniSlots: slots, miniSessions: sessions } = ctx;
  const report = (error: unknown, sessionId: string) =>
    ctx.emit('conversation/feedback', error, {
      scope: { kind: 'session', sessionId },
      workspaceId: undefined,
    });
  const t = ctx.locale.bind('conversation');
  function openPath(sessionId: string, workspaceId: string | undefined, path: string) {
    if (path.startsWith('/')) {
      report(t('relativeLink'), sessionId);
      return;
    }
    const preview = ctx.get('miniFilePreview');
    if (workspaceId && preview) preview.open({ kind: 'workspace', workspaceId, path });
    else report(t('previewUnavailable'), sessionId);
  }
  const Fence = ({ language, code, children }: MarkdownFenceProps) => (
    <Slot name="conversation.chat.markdown.fence" owner={{ language, code }}>
      {children}
    </Slot>
  );
  const MarkdownView = ctx.miniMarkdown.View;
  slots.registerFactory(
    'conversation.chat.markdown',
    function Markdown({ source, streaming, revision, linkIcon, className, labels }) {
      return (
        <MarkdownView
          text={source}
          Fence={Fence}
          {...(streaming === undefined ? {} : { streaming })}
          {...(revision === undefined ? {} : { revision })}
          {...(linkIcon === undefined ? {} : { linkIcon })}
          {...(className === undefined ? {} : { className })}
          {...(labels === undefined ? {} : { labels })}
        />
      );
    },
    {
      scope: 'session',
      slots: {},
      children: { 'conversation.chat.markdown.fence': { kind: 'hoc', scope: 'session' } },
    },
  );
  const Markdown = slots.factory('conversation.chat.markdown');
  const LiveMarkdown = slots.bind(
    (owner: Observable<SlotViewProps<'session'>>, signal) => ({
      hooks: { session: sessions.acquire(owner.getSnapshot().scope.sessionId, signal) },
      Markdown,
    }),
    'conversation',
  )(({ useSession, Markdown }) => {
    const partial = useSession((value) => value.data?.partial) ?? '';
    const revision = useSession((value) => value.partialId);
    return (
      <Markdown
        source={partial}
        streaming
        revision={revision}
        className="message assistant"
        linkIcon={workspaceLinkIcon}
      />
    );
  });
  registerMessageImages(ctx);
  slots.registerFactory(
    'conversation.chat.reasoning.content',
    function ReasoningContent({ source, running, labels }) {
      return (
        <MarkdownView
          text={source}
          streaming={running}
          className="ui-record-body"
          {...(labels === undefined ? {} : { labels })}
        />
      );
    },
    { scope: 'root', slots: {} },
  );
  registerUserText(ctx, openPath);
  const UserText = slots.factory('conversation.user.text');
  slots.registerFactory(
    'conversation.chat.user.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.chat.user.content'>>) => ({
        UserText,
        Markdown,
      }),
      'conversation',
    )(({ message, visit, UserText, Markdown, t }) => {
      const notification = notificationLabel(message.origin, t);
      const text = <UserText source={message.text} workspaceId={visit.workspaceId} interactive />;
      return (
        <>
          {message.type === 'message' && (
            <Slot name="conversation.chat.user.before" owner={{ message, visit }} />
          )}
          <article className={notification ? 'async-message-body' : 'message user'}>
            <Slot name="conversation.chat.user.images" owner={{ files: message.attachments, visit }} />
            {message.text && (notification ? <Markdown source={message.text} /> : text)}
          </article>
        </>
      );
    }),
    {
      scope: 'session',
      slots: {},
      children: {
        'conversation.chat.user.before': { kind: 'chain', scope: 'session' },
        'conversation.chat.user.images': { kind: 'single', scope: 'session' },
      },
    },
  );
  const User = slots.factory('conversation.chat.user.content');
  const Footer = slots.bind(
    (
      _owner: Observable<SlotViewProps<'session'> & { visit: HistoryVisit; target: MessageFooterTarget }>,
    ) => ({}),
    'conversation',
  )(({ visit, target, t }) => {
    const message =
      target.type === 'user-message' ? target.message : target.messages.reduce((_, message) => message);
    const date = new Date(message.timestamp),
      valid = Number.isFinite(date.getTime());
    const owner = { sessionId: visit.sessionId, leafId: visit.leafId, target };
    return (
      <>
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
          {target.type === 'user-message' ? (
            <Slot name="conversation.chat.user-actions" owner={owner} />
          ) : (
            <Slot name="conversation.chat.assistant-actions" owner={owner} />
          )}
        </div>
      </>
    );
  });
  const Record = slots.bind((_owner: Observable<RecordViewProps>) => {
    const outlet = slots.outlet('conversation.record');
    return { hooks: { views: outlet }, Markdown };
  }, 'conversation')(({ record, sessionId, useViews, Markdown }) => {
    const view = useViews((views) => recordView(record, views));
    const key = view?.key ?? record.plugin + ':*';
    const command = recordCommand(record, view);
    const content = typeof record.content === 'string' ? record.content : JSON.stringify(record.content);
    const fallback =
      record.content === undefined ? (
        <p className="hint">{record.title}</p>
      ) : (
        <DisclosureRow className="ui-record" title={<span className="ui-record-label">{record.title}</span>}>
          <div className="ui-record-body">
            <Markdown source={content} />
          </div>
        </DisclosureRow>
      );
    const native = (
      <Slot name="conversation.record" entryKey={key} owner={{ record, sessionId }} fallback={fallback} />
    );
    if (command)
      return (
        <Slot
          name="conversation.chat.commandview"
          entryKey={command.name}
          owner={{ record, sessionId, command }}
          fallback={native}
        />
      );
    return (
      <div
        className="conversation-record"
        data-conversation-record={record.id}
        data-text-interaction-source=""
      >
        {native}
      </div>
    );
  });
  const Node = slots.bind((owner: Observable<SlotProps<'conversation.chat.node'>>, signal) => {
    const session = sessions.acquire(owner.getSnapshot().scope.sessionId, signal);
    const composer = ctx.miniComposer.forScope(owner.getSnapshot().scope, signal);
    return {
      hooks: { sessions },
      Record,
      Markdown,
      LiveMarkdown,
      User,
      Footer,
      retry: () => {
        void session.retry(composer.getSnapshot().options).catch((error) => {
          if (!signal.aborted) report(error, session.id);
        });
      },
    };
  }, 'conversation')(({
    row,
    visit,
    retryable,
    scope,
    signal,
    useSessions,
    Record,
    Markdown,
    LiveMarkdown,
    User,
    Footer,
    retry,
    t,
  }) => {
    const catalog = useSessions((value) => value);
    function part(entry: TurnPart) {
      if (entry.type === 'record')
        return (
          <Record
            key={'record:' + entry.id}
            record={entry}
            sessionId={visit.sessionId}
            scope={scope}
            signal={signal}
          />
        );
      if (entry.type === 'text')
        return (
          <Markdown
            key={'text:' + entry.id}
            source={entry.text}
            className="message assistant"
            linkIcon={workspaceLinkIcon}
          />
        );
      return <LiveMarkdown key="partial" scope={scope} signal={signal} />;
    }
    let content;
    if (row.type === 'record')
      return <Record record={row} sessionId={visit.sessionId} scope={scope} signal={signal} />;
    else if (row.type === 'termination')
      content = <Termination run={row} t={t} retry={retryable ? retry : undefined} />;
    else if (row.type === 'message' || row.type === 'input') {
      const body = <User message={row} visit={visit} />;
      const notification = notificationLabel(row.origin, t);
      if (notification) {
        const title = catalog.find(({ id }) => id === row.origin.senderSessionId)?.title;
        content = (
          <DisclosureRow
            className="async-message ui-record"
            title={
              <span className="ui-record-label">
                {notification}
                {title && ' · ' + title}
              </span>
            }
          >
            {body}
          </DisclosureRow>
        );
      } else
        content = (
          <div className="message-row user">
            {body}
            {row.type === 'message' ? (
              <Footer
                visit={visit}
                target={{ type: 'user-message', message: row, rawText: row.text }}
                scope={scope}
                signal={signal}
              />
            ) : (
              row.state === 'failed' && (
                <span className="status error" role="status">
                  {row.reason ?? t('deliveryFailed')}
                </span>
              )
            )}
          </div>
        );
    } else {
      const { execution, reply, messages, completed } = row;
      const rawText = [...execution, ...reply]
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n\n');
      content = (
        <div className="message-row assistant assistant-turn">
          {execution.length > 0 && (
            <DisclosureRow
              className="ui-record execution-group"
              open
              title={<span className="ui-record-label">{t('executionDetails')}</span>}
            >
              <div className="ui-record-body">{execution.map(part)}</div>
            </DisclosureRow>
          )}
          {reply.map(part)}
          {completed && (
            <Slot
              name="conversation.chat.turnTail"
              owner={{
                sessionId: visit.sessionId,
                leafId: visit.leafId,
                turn: { id: row.id, runId: row.runId, messages: messages ?? [], rawText },
              }}
            />
          )}
          {completed && messages && (
            <Footer
              visit={visit}
              scope={scope}
              signal={signal}
              target={{
                type: 'assistant-turn',
                messages,
                rawText,
              }}
            />
          )}
        </div>
      );
    }
    return <div data-text-interaction-source="">{content}</div>;
  });
  slots.register(
    'conversation.chat.flow',
    slots.bind((owner: Observable<SlotViewProps<'session'>>, signal) => {
      const session = sessions.acquire(owner.getSnapshot().scope.sessionId, signal);
      const composer = ctx.miniComposer.forScope(owner.getSnapshot().scope, signal);
      return {
        hooks: {
          session,
          rows: createTimeline(session, slots.outlet('conversation.record'), signal),
          composer,
          sessions,
          interactions: slots.outlet('conversation.chat.text-interaction'),
        },
        Node,
        report: (error: unknown) => report(error, session.id),
        openPath: (path: string) =>
          openPath(session.id, sessions.find(session.id)?.workspaceId ?? undefined, path),
        markViewed: (id: string, result: string) => sessions.markViewed(id, result),
      };
    }, 'conversation')(function History({
      scope,
      signal,
      useSession,
      useRows,
      useComposer,
      useSessions,
      useInteractions,
      Node,
      openPath,
      report,
      markViewed,
      t,
      localeRevision,
    }) {
      const run = useSession((value) => value.data?.run),
        leafId = useSession((value) => value.data?.leafId);
      const rows = useRows((value) => value),
        sending = useComposer((value) => value.awaitingAcceptance);
      const workspaceId = useSessions(
        (entries) => entries.find(({ id }) => id === scope.sessionId)?.workspaceId ?? undefined,
      );
      const sessionId = scope.sessionId;
      const frame = useRef<HTMLDivElement>(null);
      const surface = useRef<HTMLDivElement>(null);
      const interaction = useTextInteraction(
        frame,
        surface,
        useInteractions((value) => value),
        sessionId,
        signal,
        report,
      );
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
          else if (parent.clientHeight && parent.scrollHeight - parent.clientHeight - parent.scrollTop <= 24)
            returnToBottom();
        });
        resize.observe(parent);
        resize.observe(messages.current!);
        return () => resize.disconnect();
      }, [following, scroll, returnToBottom]);

      useLayoutEffect(returnToBottom, [signal, returnToBottom]);
      useLayoutEffect(() => {
        if (sending) returnToBottom();
      }, [sending, returnToBottom]);

      const visit: HistoryVisit | undefined = useMemo(
        () => (leafId === undefined ? undefined : { workspaceId, sessionId, leafId }),
        [workspaceId, sessionId, leafId],
      );

      useLayoutEffect(() => {
        const target = resultEnd.current;
        const root = viewport.current;
        if (!target || !root || !sessionId || !result) return;
        let visible = false;
        const acknowledge = () => {
          if (!visible || document.visibilityState !== 'visible' || !root.clientHeight || signal.aborted)
            return;
          const bounds = target.getBoundingClientRect();
          const front = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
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
      }, [sessionId, result, signal]);
      return (
        <div className="conversation-chat" ref={frame}>
          <div className="conversation-chat-aside">
            <Slot name="conversation.chat.aside" />
          </div>
          <section
            className="messages"
            aria-label={t('messages')}
            ref={viewport}
            onScroll={({ currentTarget: view }) => {
              if (following && view.scrollTop === followedOffset.current) return;
              if (view.clientHeight)
                setFollowing(view.scrollHeight - view.clientHeight - view.scrollTop <= 24);
            }}
          >
            <div className="message-list ui-content-width" ref={messages}>
              {visit && (
                <>
                  {rows.map((row) => {
                    let key = row.type + ':' + row.id;
                    if (row.type === 'input') key = 'user:' + row.id;
                    else if (row.type === 'message' && row.messageId) key = 'user:' + row.messageId;
                    const owner = {
                      ...nodeRow(row),
                      visit,
                      retryable: Boolean(row.type === 'termination' && run?.id === row.id && run.retryable),
                    };
                    return (
                      <Slot
                        key={key}
                        name="conversation.chat.node"
                        entryKey={row.type}
                        owner={owner}
                        fallback={<Node {...owner} scope={scope} signal={signal} />}
                      />
                    );
                  })}
                  {result && (
                    <span ref={resultEnd} className="conversation-result-receipt" aria-hidden="true" />
                  )}
                </>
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
          {interaction.active && interaction.owner && (
            <div
              ref={surface}
              className="conversation-text-interaction"
              role="dialog"
              aria-label={t('textActions')}
              style={
                {
                  '--interaction-x': interaction.active.x + 'px',
                  '--interaction-y': interaction.active.y + 'px',
                } as CSSProperties
              }
            >
              <Slot
                name="conversation.chat.text-interaction"
                entryKey={interaction.active.entry.key!}
                owner={interaction.owner}
              />
            </div>
          )}
        </div>
      );
    }),
    {
      children: {
        'conversation.record': { kind: 'keyed', scope: 'session' },
        'conversation.chat.commandview': { kind: 'keyed', scope: 'session' },
        'conversation.chat.node': {
          kind: 'keyed',
          scope: 'session',
          keys: ['message', 'input', 'record', 'termination', 'turn'],
        },
        'conversation.chat.user-actions': { kind: 'list', scope: 'session' },
        'conversation.chat.assistant-actions': { kind: 'list', scope: 'session' },
        'conversation.chat.turnTail': { kind: 'list', scope: 'session' },
        'conversation.chat.aside': { kind: 'single', scope: 'session' },
        'conversation.chat.text-interaction': { kind: 'keyed', scope: 'session' },
      },
    },
  );
}
