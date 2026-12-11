import { useEffect, useRef, useState } from 'react';
import { Button, DisclosureRow, IconButton, PanelHeader } from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { Context } from 'mini-harness/cordis';
import type { ComposerViewProps } from '@mini-harness/client-conversation/browser/composer-api';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { ApprovalChoice } from '@mini-harness/approval/shared';
import { isRunning } from '@mini-harness/conversation/stream';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { ApprovalCardInput } from './api.ts';
import type { ApprovalView } from './approval-data.ts';

export function registerApprovalCard(ctx: Context) {
  const { miniSlots: slots } = ctx;
  const Card = slots.bind(
    (_owner: Observable<ApprovalCardInput & SlotViewProps<'session'>>) => ({}),
    'approval',
  )(function ApprovalCard({
    title,
    description,
    warning,
    subject,
    callId,
    allowLabel,
    alwaysLabel,
    canAnswer,
    onAllow,
    onReject,
    onAlways,
    signal,
    t,
    formatError,
  }) {
    const pending = useRef(false);
    const composing = useRef(false);
    const compositionEnded = useRef(false);
    const [answered, setAnswered] = useState(false);
    const [error, setError] = useState<unknown>();
    async function answer(send: () => Promise<void>) {
      if (signal.aborted || pending.current || !canAnswer()) return;
      pending.current = true;
      setAnswered(true);
      setError(undefined);
      try {
        await send();
      } catch (failure) {
        if (signal.aborted || !canAnswer()) return;
        pending.current = false;
        setAnswered(false);
        setError(failure);
      }
    }
    const disabled = answered || !canAnswer();
    return (
      <section
        className="approval-card ui-card ui-stack"
        aria-busy={answered}
        onCompositionStartCapture={() => {
          composing.current = true;
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
          compositionEnded.current = true;
        }}
        onKeyUpCapture={() => {
          compositionEnded.current = false;
        }}
        onKeyDown={(event) => {
          const target = event.target;
          if (
            event.defaultPrevented ||
            !(target instanceof Element) ||
            !event.currentTarget.contains(document.activeElement) ||
            target.closest('input,textarea,select,[contenteditable="true"]') ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey
          )
            return;
          if (event.key !== 'Enter' && event.key !== 'Escape') return;
          if (event.key === 'Enter' && target.closest('button,a[href],[role="button"]')) return;
          event.preventDefault();
          event.stopPropagation();
          if (
            event.repeat ||
            composing.current ||
            compositionEnded.current ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          void answer(event.key === 'Enter' ? onAllow : onReject);
        }}
      >
        {subject && (
          <div className="ui-row">
            {subject.icon && <img src={subject.icon} alt="" width="32" height="32" draggable={false} />}
            <span>{subject.name}</span>
          </div>
        )}
        <PanelHeader title={title} />
        <div tabIndex={0} className="ui-stack">
          {description && <p className="approval-description">{description}</p>}
          {warning && (
            <DisclosureRow title={warning.label}>
              <strong>{warning.title}</strong>
              <p className="approval-description">{warning.detail}</p>
            </DisclosureRow>
          )}
          {callId !== undefined && <Slot name="conversation.approval.detail" owner={{ callId }} />}
        </div>
        {error !== undefined && (
          <p role="alert" className="form-error">
            {formatError(error)}
          </p>
        )}
        <div className="approval-actions">
          <Button disabled={disabled} onClick={() => void answer(onReject)}>
            {t('deny')}
          </Button>
          {onAlways && (
            <Button disabled={disabled} onClick={() => void answer(onAlways)}>
              {alwaysLabel ?? t('always')}
            </Button>
          )}
          <Button disabled={disabled} variant="primary" onClick={() => void answer(onAllow)}>
            {allowLabel ?? t('once')}
          </Button>
        </div>
      </section>
    );
  });
  slots.registerFactory(
    'conversation.approval.card',
    function ApprovalCard(props) {
      return <Card key={props.requestKey} {...props} />;
    },
    {
      scope: 'session',
      slots: {},
      children: { 'conversation.approval.detail': { kind: 'single', scope: 'session' } },
    },
  );
}

export function registerApprovals(ctx: Context) {
  const { miniSlots: slots, miniApprovals: approvals } = ctx;
  registerApprovalCard(ctx);
  const Card = slots.factory('conversation.approval.card');
  const NativeCard = slots.bind(
    (
      owner: Observable<
        SlotViewProps<'session'> & {
          approval: ApprovalView;
          now: number;
        }
      >,
      signal,
    ) => {
      const canAnswer = () => {
        const { approval } = owner.getSnapshot();
        return (
          !signal.aborted &&
          approvals
            .getSnapshot()
            .some(
              (current) =>
                current.id === approval.id &&
                current.sessionId === approval.sessionId &&
                current.deadline > performance.now(),
            )
        );
      };
      return {
        Card,
        canAnswer,
        decide: (choice: ApprovalChoice) => {
          if (!canAnswer()) return Promise.resolve();
          return approvals.decide(owner.getSnapshot().approval.id, choice);
        },
      };
    },
    'approval',
  )(function NativeApproval({ approval, now, Card, canAnswer, decide, text, t }) {
    return (
      <div className="ui-stack">
        <span className="ui-meta approval-countdown">
          {t('remaining', { seconds: Math.max(0, Math.ceil((approval.deadline - now) / 1000)) })}
        </span>
        <Card
          requestKey={approval.id}
          title={text(approval.title)}
          description={approval.message}
          subject={{ name: approval.source }}
          canAnswer={canAnswer}
          alwaysLabel={t('session')}
          onAllow={() => decide('once')}
          onReject={() => decide('deny')}
          onAlways={() => decide('session')}
        />
      </div>
    );
  });
  slots.register(
    'conversation.composer',
    slots.bind((owner: Observable<ComposerViewProps & { matched: readonly ApprovalView[] }>, signal) => {
      const { scope } = owner.getSnapshot();
      const session =
        scope.kind === 'session' ? ctx.miniSessions.acquire(scope.sessionId, signal) : undefined;
      return {
        NativeCard,
        hooks: {
          session: {
            getSnapshot: () => session?.getSnapshot(),
            subscribe: (listener: () => void) => session?.subscribe(listener) ?? (() => {}),
          },
        },
        cancel: () => {
          void session?.cancel().catch((error) => {
            if (!signal.aborted) ctx.emit('conversation/feedback', error, { scope, workspaceId: undefined });
          });
        },
      };
    }, 'approval')(function ApprovalPanel({ matched, NativeCard, useSession, cancel, t, signal }) {
      const run = useSession((value) => value);
      const [now, setNow] = useState(() => performance.now());
      useEffect(() => {
        const timer = setInterval(() => setNow(performance.now()), 250);
        return () => clearInterval(timer);
      }, []);
      return (
        <section className="approval-composer ui-stack">
          <div className="approval-list ui-stack">
            {matched.map((approval) => (
              <NativeCard
                key={approval.id}
                approval={approval}
                now={now}
                scope={{ kind: 'session', sessionId: approval.sessionId }}
                signal={signal}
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
    }),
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
