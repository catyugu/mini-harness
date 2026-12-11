import { useEffect, useState } from 'react';
import { Button, IconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type { CurrentSession } from '@mini-harness/client-conversation/browser/session-data';
import { approvalChoices, type ApprovalChoice } from '@mini-harness/approval/shared';
import type { ApprovalView } from './approval-data.ts';
import { isRunning } from '@mini-harness/conversation/stream';
import type { SlotViewProps, PropsLocale, TranslateNS } from '@mini-harness/ui-slots/browser/api';

function ApprovalCard({
  approval,
  signal,
  decide,
  t,
  text,
}: {
  approval: ApprovalView;
  signal: AbortSignal;
  decide(approval: ApprovalView, choice: ApprovalChoice): Promise<void>;
  t: TranslateNS<'approval'>;
  text: PropsLocale<'approval'>['text'];
}) {
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const remaining = Math.max(0, Math.ceil((approval.deadline - now) / 1000));
  return (
    <section className="approval-card ui-card ui-stack">
      <header className="approval-heading">
        <strong>{text(approval.title)}</strong>
        <small className="ui-meta">{approval.source}</small>
        <small className="ui-meta approval-countdown">{t('remaining', { seconds: remaining })}</small>
      </header>
      <pre className="code-block">{approval.message}</pre>
      <div className="approval-actions">
        {approvalChoices.map((choice) => (
          <Button
            key={choice}
            disabled={sending}
            variant={choice === 'once' ? 'primary' : 'secondary'}
            onClick={async () => {
              if (signal.aborted) return;
              setSending(true);
              try {
                await decide(approval, choice);
              } finally {
                if (!signal.aborted) setSending(false);
              }
            }}
          >
            {t(choice)}
          </Button>
        ))}
      </div>
    </section>
  );
}

export function approvalHeader(ctx: Context) {
  const { miniSelection: selection, miniApprovals: approvals, miniComposer: composer } = ctx;
  const current: CurrentSession = ctx.miniSessions.current;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  return ctx.miniSlots.bind(
    (owner: SlotViewProps) => ({
      hooks: { selection, approvals, session: current, composer },
      decide: async (approval: ApprovalView, choice: ApprovalChoice) => {
        if (selection.activeConversation !== approval.sessionId) return;
        try {
          await approvals.decide(approval.id, choice);
        } catch (error) {
          if (selection.activeConversation === approval.sessionId) report(error);
        }
      },
      cancel: () => {
        const visit = current.signal;
        void current
          .current()
          ?.cancel()
          .catch((error) => {
            if (!owner.signal.aborted && !visit.aborted) report(error);
          });
      },
    }),
    function Approvals({
      signal,
      useSelection,
      useApprovals,
      useSession,
      useComposer,
      decide,
      cancel,
      t,
      text,
    }) {
      const active = useSelection((value) => value.sessionId);
      const pending = useApprovals((value) => value.filter(({ sessionId }) => sessionId === active));
      const run = useSession((value) => value);
      const draft = useComposer((value) => value);
      const hasInput = Boolean(draft.text.trim() || draft.attachments.length || draft.loading);
      return (
        <>
          <div className="approval-list ui-stack" hidden={!pending.length}>
            {pending.map((approval) => (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                signal={signal}
                decide={decide}
                t={t}
                text={text}
              />
            ))}
          </div>
          {pending.length > 0 && run && isRunning(run.data?.run) && hasInput && (
            <div className="ui-row approval-actions">
              <IconButton
                name="stop"
                label={t('stopResponse')}
                disabled={run.operation === 'cancel'}
                onClick={cancel}
              />
            </div>
          )}
        </>
      );
    },
    'approval',
  );
}
