import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { RunTermination } from '@mini-harness/conversation/stream';
import { bindMarkdownNavigation, workspaceLinkIcon } from '@mini-harness/workspaces/navigation';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import { DisclosureRow, FileTypeIcon, IconButton } from '@mini-harness/ui-components';
import type { StoredAttachment } from '@mini-harness/input/message';
import type { MarkdownFenceProps } from '@mini-harness/ui-markdown';
import type { HistoryVisit, RecordViewProps, MessageFooterTarget, TextNode } from '../history-api.tsx';
import type {
  FactoryViewProps,
  SlotProps,
  SlotViewProps,
  TranslateNS,
} from '@mini-harness/ui-slots/browser/api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { imageMimeType } from '@mini-harness/input/attachment';
import { FileAttachment } from './attachment-view.tsx';
import { references } from './file-references.ts';
import { notificationLabel } from './notification.ts';
import { terminalResult } from '../session-data/receipts.ts';
import { createTimeline, type TurnPart } from './timeline.ts';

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
  const report = (error: unknown, sessionId: string) => ctx.emit('conversation/feedback', error, sessionId);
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
  const Fence = slots.bind(
    (_owner: Observable<MarkdownFenceProps>) => ({
      outlet: slots.outlet('conversation.chat.markdown.fence'),
    }),
    ({ outlet, language, code, children }) => (
      <Slot outlet={outlet} owner={{ language, code }}>
        {children}
      </Slot>
    ),
    'conversation',
  );
  const MarkdownView = ctx.miniMarkdown.View;
  slots.registerFactory(
    'conversation.chat.markdown',
    function Markdown({ source, streaming, revision, linkIcon, className }) {
      return (
        <MarkdownView
          text={source}
          Fence={Fence}
          {...(streaming === undefined ? {} : { streaming })}
          {...(revision === undefined ? {} : { revision })}
          {...(linkIcon === undefined ? {} : { linkIcon })}
          {...(className === undefined ? {} : { className })}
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
    ({ useSession, Markdown }) => {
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
    },
    'conversation',
  );
  const previewChanged = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const noImage: { data?: string; error?: unknown; pending: boolean } = { pending: false };
  const StoredFile = slots.bind(
    (
      owner: Observable<SlotViewProps<'session'> & { file: StoredAttachment; visit: HistoryVisit }>,
      signal,
    ) => {
      const { file, visit } = owner.getSnapshot();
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
            : { getSnapshot: () => noImage, subscribe: () => () => {} },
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
    ({ file, useImage, useTarget, open, t, formatError }) => {
      const image = useImage((value) => value),
        target = useTarget((value) => value);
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
  slots.registerFactory(
    'conversation.images.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.images.content'>>) => ({ StoredFile }),
      ({ images, signal, StoredFile, t }) => {
        const content =
          images.kind === 'attachments'
            ? images.files.map((file, index) => (
                <StoredFile
                  key={file.id + ':' + index}
                  file={file}
                  visit={images.visit}
                  scope={{ kind: 'session', sessionId: images.visit.sessionId }}
                  signal={signal}
                />
              ))
            : images.content.map(
                (block, index) =>
                  block.type === 'image' &&
                  imageMimeType.test(block.mimeType) &&
                  block.data && (
                    <img
                      key={index}
                      loading="lazy"
                      alt={t('attachments')}
                      src={'data:' + block.mimeType + ';base64,' + block.data}
                    />
                  ),
              );
        return (
          <div className="message-attachments" role="group" aria-label={t('attachments')}>
            {content}
          </div>
        );
      },
      'conversation',
    ),
    { scope: 'root', slots: {} },
  );
  const Images = slots.factory('conversation.images.content');
  slots.register(
    'conversation.chat.message.images',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.chat.message.images'>>) => ({ Images }),
      ({ files, visit, Images }) =>
        files.length ? <Images images={{ kind: 'attachments', files, visit }} /> : null,
      'conversation',
    ),
    {},
  );
  slots.register(
    'conversation.chat.user.images',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.chat.user.images'>>) => ({
        outlet: slots.outlet('conversation.chat.message.images'),
      }),
      ({ outlet, files, visit }) => <Slot outlet={outlet} owner={{ files, visit }} />,
      'conversation',
    ),
    { children: { 'conversation.chat.message.images': { kind: 'single', scope: 'session' } } },
  );
  slots.register(
    'conversation.trajectory.images',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.trajectory.images'>>) => ({ Images }),
      ({ content, Images }) => <Images images={{ kind: 'inline', content }} />,
      'conversation',
    ),
    {},
  );
  slots.registerFactory(
    'conversation.chat.reasoning.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.chat.reasoning.content'>>) => ({
        body: slots.outlet('conversation.chat.reasoning.body'),
      }),
      ({ title, record, sessionId, body }) => (
        <DisclosureRow
          className="assistant-reasoning ui-record"
          title={<span className="ui-record-label">{title}</span>}
        >
          <Slot outlet={body} scope={{ kind: 'session', sessionId }} owner={{ record, sessionId }} />
        </DisclosureRow>
      ),
      'conversation',
    ),
    {
      scope: 'root',
      slots: {},
      children: { 'conversation.chat.reasoning.body': { kind: 'single', scope: 'session' } },
    },
  );
  slots.registerFactory(
    'conversation.user.text',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.user.text'>>) => ({
        outlet: slots.outlet('conversation.user.text.node'),
        interaction: slots.outlet('conversation.chat.text-interaction'),
      }),
      ({ source, workspaceId, outlet, interaction }) => {
        const node = (key: string, props: TextNode) => (
          <Slot
            key={key}
            outlet={outlet}
            entryKey={props.path === undefined ? 'text' : 'file'}
            owner={props}
            fallback={
              <Slot
                outlet={interaction}
                entryKey={props.path === undefined ? 'text' : 'file'}
                owner={props}
                fallback={props.source}
              />
            }
          />
        );
        let offset = 0;
        const parts = references(source).flatMap(({ start, end, path }) => {
          const before = source.slice(offset, start);
          offset = end;
          return [
            node(start + ':text', { source: before, workspaceId }),
            node(start + ':file', { source: path, path, workspaceId }),
          ];
        });
        return (
          <div className="user-text">
            {parts}
            {node('tail', { source: source.slice(offset), workspaceId })}
          </div>
        );
      },
      'conversation',
    ),
    {
      scope: 'session',
      slots: {},
      children: {
        'conversation.user.text.node': { kind: 'keyed', scope: 'session' },
        'conversation.chat.text-interaction': { kind: 'keyed', scope: 'session' },
      },
    },
  );
  slots.register('conversation.chat.text-interaction', ({ source }) => <>{source}</>, { key: 'text' });
  slots.register(
    'conversation.chat.text-interaction',
    slots.bind(
      (owner: Observable<TextNode & SlotViewProps<'session'>>) => ({
        open: () => {
          const value = owner.getSnapshot();
          if (value.path) openPath(value.scope.sessionId, value.workspaceId, value.path);
        },
      }),
      ({ source, path, open }) => (
        <button
          type="button"
          className="file-reference"
          title={path}
          onMouseDown={(event) => event.preventDefault()}
          onClick={open}
        >
          <FileTypeIcon path={path ?? source} />
          {source}
        </button>
      ),
      'conversation',
    ),
    { key: 'file' },
  );
  const UserText = slots.factory('conversation.user.text');
  slots.registerFactory(
    'conversation.chat.user.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.chat.user.content'>>) => ({
        before: slots.outlet('conversation.chat.user.before'),
        images: slots.outlet('conversation.chat.user.images'),
        commands: slots.outlet('conversation.chat.commandview'),
        UserText,
        Markdown,
      }),
      ({ message, visit, before, images, commands, UserText, Markdown, t }) => {
        const notification = notificationLabel(message.origin, t);
        const command = /^\/([\w:-]+)(?:\s|$)/.exec(message.text)?.[1];
        const text = <UserText source={message.text} workspaceId={visit.workspaceId} />;
        return (
          <>
            <Slot outlet={before} owner={{ message, visit }} />
            <article className={notification ? 'async-message-body' : 'message user'}>
              <Slot outlet={images} owner={{ files: message.attachments, visit }} />
              {message.text &&
                (notification ? (
                  <Markdown source={message.text} />
                ) : (
                  <Slot
                    outlet={commands}
                    entryKey={command ?? ''}
                    owner={{ message, visit }}
                    fallback={text}
                  />
                ))}
            </article>
          </>
        );
      },
      'conversation',
    ),
    {
      scope: 'session',
      slots: {},
      children: {
        'conversation.chat.user.before': { kind: 'chain', scope: 'session' },
        'conversation.chat.user.images': { kind: 'single', scope: 'session' },
        'conversation.chat.commandview': { kind: 'keyed', scope: 'session' },
      },
    },
  );
  const User = slots.factory('conversation.chat.user.content');
  const Footer = slots.bind(
    (
      _owner: Observable<SlotViewProps<'session'> & { visit: HistoryVisit; target: MessageFooterTarget }>,
    ) => ({
      user: slots.outlet('conversation.chat.user-actions'),
      assistant: slots.outlet('conversation.chat.assistant-actions'),
      tail: slots.outlet('conversation.chat.turnTail'),
    }),
    ({ visit, target, user, assistant, tail, t }) => {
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
              <Slot outlet={user} owner={owner} />
            ) : (
              <Slot outlet={assistant} owner={owner} />
            )}
          </div>
          {target.type === 'assistant-turn' && <Slot outlet={tail} owner={owner} />}
        </>
      );
    },
    'conversation',
  );
  const Record = slots.bind(
    (_owner: Observable<RecordViewProps>) => {
      const outlet = slots.outlet('conversation.record');
      return { outlet, hooks: { views: outlet }, Markdown };
    },
    ({ record, sessionId, outlet, useViews, Markdown }) => {
      const exact = record.plugin + ':' + record.kind;
      const key = useViews((views) =>
        views.some((view) => view.key === exact) ? exact : record.plugin + ':*',
      );
      const content = typeof record.content === 'string' ? record.content : JSON.stringify(record.content);
      const fallback =
        record.content === undefined ? (
          <p className="hint">{record.title}</p>
        ) : (
          <DisclosureRow
            className="ui-record"
            title={<span className="ui-record-label">{record.title}</span>}
          >
            <div className="ui-record-body">
              <Markdown source={content} />
            </div>
          </DisclosureRow>
        );
      return (
        <div className="conversation-record" data-conversation-record={record.id}>
          <Slot outlet={outlet} entryKey={key} owner={{ record, sessionId }} fallback={fallback} />
        </div>
      );
    },
    'conversation',
  );
  const Node = slots.bind(
    (owner: Observable<SlotProps<'conversation.chat.node'>>, signal) => {
      const session = sessions.acquire(owner.getSnapshot().scope.sessionId, signal);
      const composer = ctx.miniComposer.forScope(owner.getSnapshot().scope, signal);
      return {
        hooks: { sessions },
        Record,
        Markdown,
        LiveMarkdown,
        User,
        Footer,
        aside: slots.outlet('conversation.chat.aside'),
        retry: () => {
          void session.retry(composer.getSnapshot().options).catch((error) => {
            if (!signal.aborted) report(error, session.id);
          });
        },
      };
    },
    ({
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
      aside,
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
        content = <Record record={row} sessionId={visit.sessionId} scope={scope} signal={signal} />;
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
        const { execution, reply, messages } = row;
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
            {messages && (
              <Footer
                visit={visit}
                scope={scope}
                signal={signal}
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
      return (
        <>
          {content}
          <Slot outlet={aside} owner={{ row, visit, retryable }} />
        </>
      );
    },
    'conversation',
  );
  slots.register(
    'conversation.chat.flow',
    slots.bind(
      (owner: Observable<SlotViewProps<'session'>>, signal) => {
        const session = sessions.acquire(owner.getSnapshot().scope.sessionId, signal);
        const composer = ctx.miniComposer.forScope(owner.getSnapshot().scope, signal);
        return {
          hooks: {
            session,
            rows: createTimeline(session, slots.outlet('conversation.record'), signal),
            composer,
            sessions,
          },
          node: slots.outlet('conversation.chat.node'),
          Node,
          report: (error: unknown) => report(error, session.id),
          openPath: (path: string) =>
            openPath(session.id, sessions.find(session.id)?.workspaceId ?? undefined, path),
          markViewed: (id: string, result: string) => sessions.markViewed(id, result),
        };
      },
      function History({
        scope,
        signal,
        useSession,
        useRows,
        useComposer,
        useSessions,
        node,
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
        }, [sessionId, result, signal]);
        return (
          <>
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
                        row,
                        visit,
                        retryable: Boolean(row.type === 'termination' && run?.id === row.id && run.retryable),
                      };
                      return (
                        <Slot
                          key={key}
                          outlet={node}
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
          </>
        );
      },
      'conversation',
    ),
    {
      children: {
        'conversation.record': { kind: 'keyed', scope: 'session' },
        'conversation.chat.node': { kind: 'keyed', scope: 'session' },
        'conversation.chat.user-actions': { kind: 'list', scope: 'session' },
        'conversation.chat.assistant-actions': { kind: 'list', scope: 'session' },
        'conversation.chat.turnTail': { kind: 'list', scope: 'session' },
        'conversation.chat.aside': { kind: 'single', scope: 'session' },
      },
    },
  );
}
