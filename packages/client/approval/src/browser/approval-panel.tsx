import { useEffect, useState } from 'react';
import { Button, IconButton, PanelHeader } from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { Context } from 'mini-harness/cordis';
import type { ComposerViewProps } from '@mini-harness/client-conversation/browser/composer-api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { approvalChoices, type ApprovalChoice } from '@mini-harness/approval/shared';
import type { ApprovalView } from './approval-data.ts';
import { isRunning } from '@mini-harness/conversation/stream';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.approval.detail': { kind: 'single'; scope: 'session'; props: { approval: ApprovalView } };
  }
  interface SlotFactoryMap {
    'conversation.approval.card': { scope: 'session'; props: { approval: ApprovalView } };
  }
}

export function registerApprovals(ctx: Context) {
  const { miniSlots: slots, miniApprovals: approvals } = ctx;
  slots.registerFactory(
    'conversation.approval.card',
    slots.bind(
      (owner: Observable<FactoryViewProps<'conversation.approval.card'>>, signal) => ({
        detail: slots.outlet('conversation.approval.detail'),
        decide: async (choice: ApprovalChoice) => {
          const { scope, approval } = owner.getSnapshot();
          try {
            await approvals.decide(approval.id, choice);
          } catch (error) {
            if (!signal.aborted) ctx.emit('conversation/feedback', error, scope.sessionId);
          }
        },
      }),
      function ApprovalCard({ approval, signal, detail, decide, t, text }) {
        const [sending, setSending] = useState(false);
        const [now, setNow] = useState(() => performance.now());
        useEffect(() => {
          const timer = setInterval(() => setNow(performance.now()), 250);
          return () => clearInterval(timer);
        }, []);
        const remaining = Math.max(0, Math.ceil((approval.deadline - now) / 1000));
        return (
          <section className="approval-card ui-card ui-stack">
            <PanelHeader
              title={text(approval.title)}
              description={approval.source}
              actions={
                <span className="ui-meta approval-countdown">{t('remaining', { seconds: remaining })}</span>
              }
            />
            <Slot outlet={detail} owner={{ approval }} />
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
                      await decide(choice);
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
      },
      'approval',
    ),
    {
      scope: 'session',
      slots: {},
      children: { 'conversation.approval.detail': { kind: 'single', scope: 'session' } },
    },
  );
  slots.register(
    'conversation.approval.detail',
    ({ approval }) => <pre className="code-block">{approval.message}</pre>,
    {},
  );
  const Card = slots.factory('conversation.approval.card');
  slots.register(
    'conversation.composer',
    slots.bind(
      (owner: Observable<ComposerViewProps & { matched: readonly ApprovalView[] }>, signal) => {
        const { scope } = owner.getSnapshot();
        const session =
          scope.kind === 'session' ? ctx.miniSessions.acquire(scope.sessionId, signal) : undefined;
        return {
          Card,
          hooks: {
            session: {
              getSnapshot: () => session?.getSnapshot(),
              subscribe: (listener: () => void) => session?.subscribe(listener) ?? (() => {}),
            },
          },
          cancel: () => {
            void session?.cancel().catch((error) => {
              if (!signal.aborted) ctx.emit('conversation/feedback', error, session.id);
            });
          },
        };
      },
      ({ matched, Card, useSession, cancel, t }) => {
        const run = useSession((value) => value);
        return (
          <section className="approval-composer ui-stack">
            <div className="approval-list ui-stack">
              {matched.map((approval) => (
                <Card key={approval.id} approval={approval} />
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
    ),
    {
      id: 'approval',
      priority: 20,
      source: approvals,
      select({ scope }, pending) {
        const matches = pending.filter(
          ({ sessionId }) => scope.kind === 'session' && sessionId === scope.sessionId,
        );
        return matches.length ? matches : undefined;
      },
    },
  );
}
