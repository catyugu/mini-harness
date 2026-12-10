import { useState } from 'react';
import { Button, IconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { approvalChoices, type ApprovalChoice, type PendingApproval } from '@mini-harness/approval/shared';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import type { SlotViewProps, PropsLocale, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { ClientSession } from '@mini-harness/client-conversation/browser/session-data';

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
  let session: ClientSession | undefined;
  const attach = () => {
    session = selection.activeConversation
      ? ctx.miniSessions.acquire(
          selection.activeConversation,
          AbortSignal.any([selection.signal, ctx.fiber.signal]),
        )
      : undefined;
  };
  ctx.on('selection/changed', attach);
  attach();
  const empty = { getSnapshot: () => undefined, subscribe: (_listener: () => void) => () => {} };
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  return ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { selection, approvals, session: () => session ?? empty },
      decide: async (approval: PendingApproval, choice: ApprovalChoice) => {
        if (selection.activeConversation !== approval.sessionId) return;
        try {
          await approvals.decide(approval.id, choice);
        } catch (error) {
          if (selection.activeConversation === approval.sessionId) report(error);
        }
      },
      cancel: () => {
        void session?.cancel().catch(report);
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
          {run && isRunning(run.run) && (
            <div className="ui-row approval-actions">
              <IconButton
                name="stop"
                label={t('stopResponse')}
                disabled={run.status === 'cancelling'}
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
