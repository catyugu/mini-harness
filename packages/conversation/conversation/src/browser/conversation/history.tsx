import css from '../style.module.css';
import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Context } from '@mini-harness/cordis';
import type { ViewMessage } from '../../shared/message.ts';
import { type LiveRecord, type RunTermination, type InboxEntry } from '../../shared/stream.ts';
import { bindMarkdownNavigation, workspaceLinkPath } from '@mini-harness/workspaces/navigation';
import type { PreviewResource } from '@mini-harness/file-preview';
import {
  DisclosureRow,
  FileTypeIcon,
  Button,
  MarkdownText,
  UserMessageBubble,
  UserTextRun,
  ReferenceChip,
  type MarkdownLabels,
} from '@mini-harness/ui-primitives';
import type { SessionState } from '../client.ts';
import type { ResourceSnapshot } from '@mini-harness/ui-runtime';
import type { StoredAttachment } from '@mini-harness/input';
import type { MessageFooterTarget } from '../client.ts';
import type { RenderSlot, SnapshotSelector, PropsLocale, TranslateNS } from '@mini-harness/ui-slots';
import { imageMimeType } from '@mini-harness/input';
import { FileAttachment } from './attachment-view.tsx';
import { references } from './file-references.ts';
import { notificationLabel } from './notification.ts';
import { terminalResult } from '../session-data/receipts.ts';
import { createTimeline, recordIdentity, type ExecutionPart, type TurnPart } from './timeline.ts';

interface Visit {
  workspaceId: string | undefined;
  sessionId: string;
  leafId: string | null;
  signal: AbortSignal;
}

function Footer({
  renderSlot,
  visit,
  target,
  t,
}: {
  renderSlot: RenderSlot<'conversation.record' | 'conversation.message-footer'>;
  visit: Visit;
  target: MessageFooterTarget;
  t: TranslateNS<'conversation'>;
}) {
  // A re-render with the same target value must not replace the binding that owns its signal.
  const identity = target.type === 'user-message' ? target.message : target.messages;
  const stableTarget = useMemo(() => target, [target.type, identity, target.rawText]);
  const owner = useMemo(
    () => ({ leafId: visit.leafId, target: stableTarget }),
    [visit.sessionId, visit.leafId, stableTarget],
  );
  const message =
    target.type === 'user-message' ? target.message : target.messages.reduce((_, message) => message);
  const date = new Date(message.timestamp);
  const valid = Number.isFinite(date.getTime());
  return (
    <div className={css['message-footer']!} role="group" aria-label={t('messageActions')}>
      <time className={css['message-time']!} dateTime={valid ? date.toISOString() : undefined}>
        {valid &&
          date.toLocaleString(undefined, {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
      </time>
      {renderSlot('conversation.message-footer', owner, { signal: visit.signal })}
    </div>
  );
}

function RecordView({
  renderSlot,
  record,
  visit,
  labels,
}: {
  renderSlot: RenderSlot<'conversation.record' | 'conversation.message-footer'>;
  record: LiveRecord;
  visit: Visit;
  labels: MarkdownLabels;
}) {
  const [open, setOpen] = useState(false);
  const exact = record.plugin + ':' + record.kind;
  const wildcard = record.plugin + ':*';
  // Keep the binding stable while the record itself retains its identity.
  const owner = useMemo(() => ({ record }), [record, visit.sessionId]);
  const content = typeof record.content === 'string' ? record.content : JSON.stringify(record.content);
  const fallback =
    record.content === undefined ? (
      <p>{record.title}</p>
    ) : (
      <DisclosureRow title={record.title} open={open} onToggle={() => setOpen(!open)}>
        <MarkdownText text={content} labels={labels} />
      </DisclosureRow>
    );
  return (
    <div className={css['conversation-record']!} data-conversation-record={record.id}>
      {renderSlot('conversation.record', owner, {
        entryKey: [exact, wildcard],
        signal: visit.signal,
        fallback,
      })}
    </div>
  );
}

// Move the row's natural position under its sticky header before removing the body.
function anchorDisclosure(view: HTMLElement, target: EventTarget) {
  if (!(target instanceof Element)) return false;
  const trigger = target.closest('[data-disclosure-row][aria-expanded="true"]');
  if (!trigger || trigger.closest('[data-history-scroll]') !== view) return false;
  const header = trigger.closest('[data-disclosure-header]')!;
  const row = header.closest('[data-disclosure]')!;
  const offset = header.getBoundingClientRect().top - row.getBoundingClientRect().top;
  if (offset <= 0) return false;
  view.scrollTop -= offset;
  return true;
}

function atBottom(view: HTMLElement) {
  return view.scrollHeight - view.clientHeight - view.scrollTop <= 24;
}

function scrollToBottom(view: HTMLElement, offset: { current: number | undefined }) {
  if (view.clientHeight) {
    view.scrollTop = view.scrollHeight;
    offset.current = view.scrollTop;
  }
}

function ExecutionBody({ active, children }: { active: boolean; children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(active);
  const followedOffset = useRef<number>(undefined);

  useLayoutEffect(() => {
    if (!active) return;
    const view = viewport.current!;
    const follow = () => {
      if (following.current) scrollToBottom(view, followedOffset);
    };
    follow();
    const resize = new ResizeObserver(follow);
    resize.observe(view);
    resize.observe(content.current!);
    return () => resize.disconnect();
  }, [active]);

  return (
    <div
      ref={viewport}
      data-history-scroll
      onClickCapture={({ currentTarget, target }) => {
        if (anchorDisclosure(currentTarget, target)) following.current = false;
      }}
      className={css['execution-scroll']!}
      onScroll={({ currentTarget: node }) => {
        if (following.current && node.scrollTop === followedOffset.current) return;
        if (node.clientHeight) following.current = atBottom(node);
      }}
    >
      <div ref={content} data-execution-parts className={css['execution-parts']!}>
        {children}
      </div>
    </div>
  );
}

function ExecutionDetails({
  group,
  title,
  renderSlot,
  visit,
  labels,
}: {
  group: ExecutionPart;
  title: string;
  renderSlot: RenderSlot<'conversation.record' | 'conversation.message-footer'>;
  visit: Visit;
  labels: MarkdownLabels;
}) {
  const [choice, setChoice] = useState<boolean>();
  const open = choice ?? group.active;
  return (
    <DisclosureRow data-execution title={title} open={open} onToggle={() => setChoice(!open)}>
      {open && (
        <ExecutionBody active={group.active}>
          {group.records.map((record) => (
            <RecordView
              key={recordIdentity(record)}
              renderSlot={renderSlot}
              record={record}
              visit={visit}
              labels={labels}
            />
          ))}
        </ExecutionBody>
      )}
    </DisclosureRow>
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
    <div data-run-termination={run.id} data-state={run.state}>
      <div className={run.state === 'failed' ? `${css.message!} ${css.error!}` : undefined}>{title}</div>
      {retry && (
        <Button variant="ghost" size="sm" onClick={retry}>
          {t('retry')}
        </Button>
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
        <UserTextRun text={before} />
        <ReferenceChip
          icon={<FileTypeIcon path={path} />}
          label={path}
          title={path}
          onActivate={() => open(path)}
        />
      </Fragment>
    );
  });
  return (
    <>
      {links}
      <UserTextRun text={text.slice(offset)} />
    </>
  );
}

function LiveMarkdown({
  useSession,
  labels,
}: {
  useSession: SnapshotSelector<Readonly<SessionState> | undefined>;
  labels: MarkdownLabels;
}) {
  const partial = useSession((value) => value?.data?.partial) ?? '';
  return (
    <MarkdownText
      text={partial}
      streaming
      labels={labels}
      linkPath={workspaceLinkPath}
      data-message-role="assistant"
      className={css.message!}
    />
  );
}

function StoredFile({
  file,
  visit,
  useImage,
  target,
  open,
  t,
  formatError,
}: PropsLocale<'conversation'> & {
  file: StoredAttachment;
  visit: Visit;
  useImage<S>(
    descriptor: { sessionId: string; attachmentId: string } | undefined,
    select: (value: ResourceSnapshot<string>) => S,
  ): S;
  target(resource: PreviewResource, workspaceId: string | undefined): 'tab' | 'dialog' | 'media' | undefined;
  open(resource: PreviewResource, visit: Visit): void;
}) {
  const resource: PreviewResource = {
    kind: 'attachment',
    sessionId: visit.sessionId,
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
  };
  const image = useImage(
    imageMimeType.test(file.mimeType) ? { sessionId: visit.sessionId, attachmentId: file.id } : undefined,
    (value) => value,
  );
  const kind = target(resource, visit.workspaceId);
  return (
    <FileAttachment
      file={file}
      data={image.data}
      error={image.error === undefined ? undefined : formatError(image.error)}
      popup={kind && kind !== 'tab' ? 'dialog' : undefined}
      open={kind ? () => open(resource, visit) : undefined}
      t={t}
    />
  );
}

export function registerHistory(ctx: Context) {
  const { miniComposer: composer, miniSessions: sessions, miniSlots: slots } = ctx;
  const recordOutlet = slots.outlet('conversation.record');
  const previewChanged = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const t = ctx.locale.bind('conversation');
  const report = (message: unknown) => ctx.emit('conversation/feedback', message);
  slots.inject('conversation.history', () =>
    slots.register(
      {
        name: 'conversation.history',
        key: 'history',
        children: {
          'conversation.record': { kind: 'keyed', scope: 'resource' },
          'conversation.message-footer': { kind: 'list', scope: 'resource' },
        },
        locale: 'conversation',
        inject: (sessionId) => {
          const source = sessions.source(sessionId);
          return {
            hooks: {
              session: source,
              rows: createTimeline(source, recordOutlet, ctx.fiber.signal),
              preview: { getSnapshot: () => Boolean(ctx.get('miniFilePreview')), subscribe: previewChanged },
              composer,
              sessions,
            },
            keyedHooks: { image: sessions.attachmentSource },
            attachmentTarget: (resource: PreviewResource, workspaceId: string | undefined) =>
              ctx.get('miniFilePreview')?.target(resource, workspaceId).kind,
            openAttachment: (resource: PreviewResource, visit: Visit) => {
              if (!visit.signal.aborted) ctx.get('miniFilePreview')?.open(resource, visit.workspaceId);
            },
            openPath(path: string) {
              if (path.startsWith('/')) return report(t('relativeLink'));
              const workspaceId = sessions.find(sessionId)?.workspaceId;
              const preview = ctx.get('miniFilePreview');
              if (workspaceId && preview) preview.open({ kind: 'workspace', workspaceId, path });
              else report(t('previewUnavailable'));
            },
            report,
            markViewed: (id: string, result: string) => sessions.markViewed(id, result),
            retry(signal: AbortSignal) {
              const lifetime = new AbortController();
              void sessions
                .acquire(sessionId, lifetime.signal)
                .retry(composer.getSnapshot().options)
                .catch((error) => {
                  if (!signal.aborted) report(error);
                })
                .finally(() => lifetime.abort());
            },
          };
        },
      },
      function History({
        signal,
        useSession,
        useRows,
        usePreview,
        useImage,
        attachmentTarget,
        openAttachment,
        scopeId: sessionId,
        useComposer,
        useSessions,
        renderSlot,
        openPath,
        report,
        markViewed,
        retry,
        t,
        text: translateText,
        formatError,
      }) {
        const labels = useMemo(
          () => ({
            code: t('code'),
            copy: t('copy'),
            copied: t('copied'),
            copyUnavailable: t('copyUnavailable'),
            table: t('markdownTable'),
          }),
          [t],
        );
        const run = useSession((value) => value?.data?.run);
        const leafId = useSession((value) => value?.data?.leafId);
        const rows = useRows((value) => value);
        usePreview((value) => value);
        const workspaceId = useSession((value) => value?.data?.summary.workspaceId ?? undefined);
        const visitSignal = signal;
        const sending = useComposer((value) => value.awaitingAcceptance);
        const sessions = useSessions((value) => value);
        const viewport = useRef<HTMLElement>(null);
        const messages = useRef<HTMLDivElement>(null);
        const resultEnd = useRef<HTMLSpanElement>(null);
        const result = terminalResult(run);
        const [following, setFollowing] = useState(true);
        const [disclosures, setDisclosures] = useState<Readonly<Record<string, boolean>>>({});
        const followedOffset = useRef<number>(undefined);
        const scroll = useCallback(() => {
          scrollToBottom(viewport.current!, followedOffset);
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
            selector: '[data-message-role=assistant][data-markdown] a[href]',
            open: openPath,
            report,
            labels: { invalidLink: t('invalidLink'), anchorsUnsupported: t('anchorsUnsupported') },
          });
          return () => lifetime.abort();
        }, [signal, t, openPath, report]);

        useLayoutEffect(() => {
          const parent = viewport.current!;
          const resize = new ResizeObserver(() => {
            if (following) scroll();
            else if (parent.clientHeight && atBottom(parent)) returnToBottom();
          });
          resize.observe(parent);
          resize.observe(messages.current!);
          return () => resize.disconnect();
        }, [following, scroll, returnToBottom]);

        useLayoutEffect(returnToBottom, [visitSignal, returnToBottom]);
        useLayoutEffect(() => {
          if (sending) returnToBottom();
        }, [sending, returnToBottom]);

        const visit = useMemo(
          () =>
            sessionId && leafId !== undefined
              ? {
                  workspaceId,
                  sessionId,
                  leafId,
                  signal: visitSignal,
                }
              : undefined,
          [sessionId, workspaceId, leafId, visitSignal],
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
          document.addEventListener('focusin', acknowledge);
          document.addEventListener('close', acknowledge, true);
          document.addEventListener('toggle', acknowledge, true);
          return () => {
            observer.disconnect();
            document.removeEventListener('visibilitychange', acknowledge);
            document.removeEventListener('focusin', acknowledge);
            document.removeEventListener('close', acknowledge, true);
            document.removeEventListener('toggle', acknowledge, true);
          };
        }, [sessionId, result, signal, visitSignal]);

        function userMessage(message: UserMessage | (InboxEntry & { type: 'input' }), visit: Visit) {
          const text = message.text;
          const notification = notificationLabel(message.origin, t);
          const attachments = message.attachments;
          const content = (
            <>
              {attachments.length > 0 && (
                <div className={css['message-attachments']!} role="group" aria-label={t('attachments')}>
                  {attachments.map((file, index) => (
                    <StoredFile
                      key={file.id + ':' + index}
                      file={file}
                      visit={visit}
                      useImage={useImage}
                      target={attachmentTarget}
                      open={openAttachment}
                      t={t}
                      text={translateText}
                      formatError={formatError}
                    />
                  ))}
                </div>
              )}
              {text &&
                (notification ? (
                  <MarkdownText text={text} labels={labels} />
                ) : (
                  <UserText text={text} open={openPath} />
                ))}
            </>
          );
          const body = notification ? (
            <article className={css['async-message-body']!}>{content}</article>
          ) : (
            <UserMessageBubble data-message-role="user">{content}</UserMessageBubble>
          );
          if (notification) {
            const sender = message.origin.senderSessionId;
            const title = sender ? sessions.find((item) => item.id === sender)?.title : undefined;
            return (
              <DisclosureRow
                data-notification
                open={disclosures[message.id] ?? false}
                onToggle={() => setDisclosures({ ...disclosures, [message.id]: !disclosures[message.id] })}
                title={title ? notification + ' · ' + title : notification}
              >
                {body}
              </DisclosureRow>
            );
          }
          let footer;
          if (message.type === 'message') {
            footer = (
              <Footer
                renderSlot={renderSlot}
                t={t}
                visit={visit}
                target={{ type: 'user-message', message, rawText: text }}
              />
            );
          } else if (message.state === 'failed') {
            footer = (
              <span className={`${css.status!} ${css.error!}`} role="status">
                {message.reason}
              </span>
            );
          }
          return (
            <div data-message-row="user" className={`${css['message-row']!} ${css.user!}`}>
              {body}
              {footer}
            </div>
          );
        }

        function renderRows(visit: Visit) {
          const part = (entry: TurnPart) => {
            if (entry.type === 'execution')
              return (
                <ExecutionDetails
                  key={'execution:' + entry.id}
                  group={entry}
                  title={t('executionDetails')}
                  renderSlot={renderSlot}
                  visit={visit}
                  labels={labels}
                />
              );
            if (entry.type === 'text')
              return (
                <MarkdownText
                  key={'text:' + entry.id}
                  text={entry.text}
                  labels={labels}
                  data-message-role="assistant"
                  className={css.message!}
                  linkPath={workspaceLinkPath}
                />
              );
            return <LiveMarkdown key="partial" useSession={useSession} labels={labels} />;
          };
          return rows.map((row) => {
            let key = row.type + ':' + row.id;
            if (row.type === 'input') key = 'user:' + row.id;
            else if (row.type === 'message' && row.messageId) key = 'user:' + row.messageId;
            switch (row.type) {
              case 'record':
                return (
                  <RecordView
                    key={'record:' + recordIdentity(row)}
                    renderSlot={renderSlot}
                    record={row}
                    visit={visit}
                    labels={labels}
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
                            if (!signal.aborted) void retry(signal);
                          }
                        : undefined
                    }
                  />
                );
              case 'input':
              case 'message':
                return <Fragment key={key}>{userMessage(row, visit)}</Fragment>;
              case 'turn': {
                const { parts, footer } = row;
                return (
                  <div
                    key={key}
                    data-message-row="assistant"
                    className={`${css['message-row']!} ${css['assistant-turn']!}`}
                  >
                    {parts.map(part)}
                    {footer && <Footer renderSlot={renderSlot} t={t} visit={visit} target={footer} />}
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
              className={css.messages!}
              aria-label={t('messages')}
              ref={viewport}
              data-history-scroll
              onClickCapture={({ currentTarget, target }) => {
                if (anchorDisclosure(currentTarget, target)) setFollowing(false);
              }}
              onScroll={({ currentTarget: node }) => {
                if (following && node.scrollTop === followedOffset.current) return;
                if (node.clientHeight) setFollowing(atBottom(node));
              }}
            >
              <div className={css['message-list']!} ref={messages}>
                {visit && (
                  <Fragment key={visit.sessionId}>
                    {renderRows(visit)}
                    {result && (
                      <span
                        ref={resultEnd}
                        className={css['conversation-result-receipt']!}
                        aria-hidden="true"
                      />
                    )}
                  </Fragment>
                )}
              </div>
            </section>
            {!following && (
              <Button
                className={css['conversation-to-bottom']!}
                icon="chevron"
                label={t('toBottom')}
                onClick={returnToBottom}
              />
            )}
          </>
        );
      },
    ),
  );
}
