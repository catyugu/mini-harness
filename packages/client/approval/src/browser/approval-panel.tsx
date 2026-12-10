import { useState, useSyncExternalStore } from 'react';
import { Button, IconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { approvalChoices, type PendingApproval } from '@mini-harness/approval/shared';
import { isRunning } from '@mini-harness/conversation-execution/stream';

const choiceLabels = {
  deny: 'Deny',
  once: 'Allow once',
  session: 'Allow for session and forks',
};

export function approvalView(ctx: Context) {
  const { miniSelection: selection, miniApprovals: approvals, miniRunProjection: runs } = ctx;
  const subscribeRuns = (listener: () => void) => runs.subscribe(['run', 'status'], listener);
  const subscribeSelection = (listener: () => void) => ctx.on('selection/changed', listener);
  const activeConversation = () => selection.activeConversation;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  function ApprovalCard({ approval, signal }: { approval: PendingApproval; signal: AbortSignal }) {
    const [sending, setSending] = useState(false);
    return (
      <section className="approval-card ui-card ui-stack">
        <header className="approval-heading">
          <strong>{approval.title}</strong>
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
                if (signal.aborted || activeConversation() !== approval.sessionId) return;
                setSending(true);
                try {
                  await approvals.decide(approval.id, choice);
                } catch (error) {
                  if (!signal.aborted && activeConversation() === approval.sessionId) report(error);
                } finally {
                  if (!signal.aborted) setSending(false);
                }
              }}
            >
              {choiceLabels[choice]}
            </Button>
          ))}
        </div>
      </section>
    );
  }

  return function Approvals({ signal }: { signal: AbortSignal }) {
    const active = useSyncExternalStore(subscribeSelection, activeConversation);
    const pending = useSyncExternalStore(approvals.subscribe, approvals.get).filter(
      ({ sessionId }) => sessionId === active,
    );
    const run = useSyncExternalStore(subscribeRuns, runs.get);
    return (
      <section className="approval-composer ui-stack">
        <div className="approval-list ui-stack" hidden={!pending.length}>
          {pending.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} signal={signal} />
          ))}
        </div>
        {isRunning(run.run) && (
          <div className="ui-row approval-actions">
            <IconButton
              name="stop"
              label="Stop response"
              disabled={run.status === 'cancelling'}
              onClick={() => {
                if (!signal.aborted) void runs.cancel().catch(report);
              }}
            />
          </div>
        )}
      </section>
    );
  };
}
