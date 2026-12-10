import { useEffect, useState } from 'react';
import { Button, IconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type { CurrentSession } from '@mini-harness/client-conversation/browser/session-data';
import { approvalChoices, type ApprovalChoice, type PendingApproval } from '@mini-harness/approval/shared';
import { isRunning } from '@mini-harness/conversation/stream';
import type { SlotViewProps, PropsLocale, TranslateNS } from '@mini-harness/ui-slots/browser/api';

function ApprovalExpiry({ expiresAt, t }: { expiresAt: number; t: TranslateNS<'approval'> }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return (
    <small className="ui-meta approval-expiry" role="timer">
      {t('expiresIn', { seconds })}
    </small>
  );
}

function ApprovalCard({
  approval,
  signal,
  decide,
  t,
  text,
}: {
  approval: PendingApproval;
  signal: AbortSignal;
  decide(approval: PendingApproval, choice: ApprovalChoice): Promise<void>;
  t: TranslateNS<'approval'>;
  text: PropsLocale<'approval'>['text'];
}) {
  const [sending, setSending] = useState(false);
  return (
    <section className="approval-card ui-card ui-stack">
      <header className="approval-heading">
        <strong>{text(approval.title)}</strong>
        <small className="ui-meta">{approval.source}</small>
        <ApprovalExpiry expiresAt={approval.expiresAt} t={t} />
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

export function approvalView(ctx: Context) {
  const { miniSelection: selection, miniApprovals: approvals } = ctx;
  const current: CurrentSession = ctx.miniSessions.current;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  return ctx.miniSlots.bind(
    (owner: SlotViewProps) => ({
      hooks: { selection, approvals, session: current },
      decide: async (approval: PendingApproval, choice: ApprovalChoice) => {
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
    function Approvals({ signal, useSelection, useApprovals, useSession, decide, cancel, t, text }) {
      const active = useSelection((value) => value.sessionId);
      const pending = useApprovals((value) => value.filter(({ sessionId }) => sessionId === active));
      const run = useSession((value) => value);
      return (
        <section className="approval-composer ui-stack">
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
          {run && isRunning(run.data?.run) && (
            <div className="ui-row approval-actions">
              <IconButton
                name="stop"
                label={t('stopResponse')}
                disabled={run.operation === 'cancel'}
                onClick={cancel}
              />
            </div>
          )}
        </section>
      );
    },
    'approval',
  );
}
