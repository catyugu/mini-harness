import css from './style.module.css';
import { useEffect, useState } from 'react';
import { Button, CodeBlock } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';
import type { ComposerModel } from '@mini-harness/conversation/client';
import { approvalChoices, type ApprovalChoice } from '../index.ts';
import type { ApprovalView } from '../client.ts';
import { isRunning } from '@mini-harness/conversation/stream';
import type { PropsLocale, TranslateNS } from '@mini-harness/ui-slots';

function ApprovalCard({
  approval,
  signal,
  decide,
  t,
  text,
  formatError,
}: {
  approval: ApprovalView;
  signal: AbortSignal;
  decide(approval: ApprovalView, choice: ApprovalChoice): Promise<void>;
  t: TranslateNS<'approval'>;
  text: PropsLocale<'approval'>['text'];
  formatError(error: unknown): string;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>();
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const remaining = Math.max(0, Math.ceil((approval.deadline - now) / 1000));
  return (
    <section data-approval={approval.id} className={css['approval-card']!}>
      <header className={css['approval-heading']!}>
        <strong>{text(approval.title)}</strong>
        <small>{approval.source}</small>
        <small role="timer" className={css['approval-countdown']!}>
          {t('remaining', { seconds: remaining })}
        </small>
      </header>
      <CodeBlock className={css.message!} code={approval.message} highlight={false} />
      <div className={css['approval-actions']!}>
        {approvalChoices.map((choice) => (
          <Button
            key={choice}
            disabled={sending}
            variant={choice === 'once' ? 'primary' : 'outline'}
            onClick={async () => {
              if (signal.aborted) return;
              setSending(true);
              setError(undefined);
              try {
                await decide(approval, choice);
              } catch (error) {
                if (!signal.aborted) setError(error);
              } finally {
                if (!signal.aborted) setSending(false);
              }
            }}
          >
            {t(choice)}
          </Button>
        ))}
      </div>
      {error ? <p role="alert">{formatError(error)}</p> : null}
    </section>
  );
}

export function registerApprovals(ctx: Context) {
  const approvals = ctx.miniApprovals;
  const composer: ComposerModel = ctx.miniComposer;
  return ctx.miniSlots.inject('conversation.composer-header', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer-header',
        id: 'approval',
        inject: (sessionId) => ({
          hooks: { approvals, session: ctx.miniSessions.source(sessionId), composer },
          decide: (approval: ApprovalView, choice: ApprovalChoice) => approvals.decide(approval.id, choice),
          cancel: async (signal: AbortSignal) => {
            if (sessionId) await ctx.miniSessions.acquire(sessionId, signal).cancel();
          },
        }),
        locale: 'approval',
      },
      function Approvals({
        signal,
        sessionId,
        useApprovals,
        useSession,
        useComposer,
        decide,
        cancel,
        t,
        text,
        formatError,
      }) {
        const [error, setError] = useState<unknown>();
        const pending = useApprovals((value) => value.filter((approval) => approval.sessionId === sessionId));
        const run = useSession((value) => value);
        const hasInput = useComposer((value) => value.hasInput);
        const running = isRunning(run?.data?.run);
        const showStop = pending.length > 0 && running && hasInput;
        return (
          <>
            <div className={css['approval-list']!} hidden={!pending.length}>
              {pending.map((approval) => (
                <ApprovalCard
                  key={approval.id}
                  approval={approval}
                  signal={signal}
                  decide={decide}
                  t={t}
                  text={text}
                  formatError={formatError}
                />
              ))}
            </div>
            {error ? <p role="alert">{formatError(error)}</p> : null}
            {showStop && run && (
              <div data-approval-stop className={css['approval-actions']!}>
                <Button
                  icon="stop"
                  label={t('stopResponse')}
                  disabled={run.operation === 'cancel'}
                  onClick={() => {
                    setError(undefined);
                    void cancel(signal).catch((error) => {
                      if (!signal.aborted) setError(error);
                    });
                  }}
                />
              </div>
            )}
          </>
        );
      },
    ),
  );
}
