import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { ActionButton, FileTypeIcon, PanelHeader } from '@mini-harness/ui-components';
import type { PresentedOpenOutcome } from './api.ts';

export function registerDeliverables(ctx: Context) {
  ctx.miniSlots.registerFactory(
    'deliverables.file',
    ctx.miniSlots.bind(
      (_owner: Observable<FactoryViewProps<'deliverables.file'>>) => ({}),
      function DeliverableFile(props) {
        const {
          path,
          actionUrl,
          description,
          presentation,
          available,
          pending,
          onAction,
          signal,
          text,
          t,
          formatError,
        } = props;
        const [report, setReport] = useState<{ address: string; outcome: PresentedOpenOutcome }>();
        const outcome = report?.address === actionUrl ? report.outcome : undefined;
        const owner = { actionUrl, available, pending, onAction };
        async function run(action: 'open' | 'reveal') {
          const result = await onAction(action);
          if (!signal.aborted && result.kind !== 'skipped')
            setReport({ address: actionUrl, outcome: result });
        }
        return (
          <article className="ui-extension-stack">
            <PanelHeader
              title={
                <span className="ui-list-row">
                  <FileTypeIcon path={path} />
                  {path}
                </span>
              }
              description={description && text(description)}
            />
            <fieldset className="ui-actions" disabled={!available || pending}>
              <ActionButton
                icon="external"
                label={t('open')}
                run={() => run('open')}
                signal={signal}
                failureLabel={formatError}
              />
              <ActionButton
                icon="folder"
                label={t('reveal')}
                run={() => run('reveal')}
                signal={signal}
                failureLabel={formatError}
              />
              {presentation === 'delivery' && <Slot name="deliverables.file.actions" owner={owner} />}
              {presentation === 'review' && <Slot name="deliverables.review.file.actions" owner={owner} />}
            </fieldset>
            {!available && <small>{t('unavailable')}</small>}
            {outcome?.kind === 'failed' && <p role="alert">{text(outcome.failure)}</p>}
          </article>
        );
      },
      'extension-hosts',
    ),
    {
      scope: 'session',
      slots: {},
      children: {
        'deliverables.file.actions': { kind: 'list', scope: 'session' },
        'deliverables.review.file.actions': { kind: 'list', scope: 'session' },
      },
    },
  );
}
