import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Button, DisclosureRow, Icon, IconButton, PanelHeader } from '@mini-harness/ui-components';

export function registerSessionPanel(ctx: Context) {
  const slots = ctx.miniSlots;
  slots.registerFactory(
    'conversation.session.panel.fold',
    function PanelFold({ expanded, label, name, onToggle }) {
      return (
        <Button variant="quiet" aria-label={name} aria-expanded={expanded} onClick={onToggle}>
          {label}
        </Button>
      );
    },
    { scope: 'root', slots: {} },
  );
  slots.registerFactory(
    'conversation.session.panel.details',
    function PanelDetails({ title, lines, status, facts }) {
      return (
        <div className="ui-extension-stack">
          {title && <strong>{title}</strong>}
          {lines?.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
          {status && (
            <span role="status" data-state={status.state}>
              {status.label}
            </span>
          )}
          {facts?.map((fact) => (
            <span key={fact.kind} className="ui-list-row">
              <Icon name={fact.kind === 'duration' ? 'clock' : 'database'} />
              {fact.label}
            </span>
          ))}
        </div>
      );
    },
    { scope: 'root', slots: {} },
  );
  const Fold = slots.factory('conversation.session.panel.fold');
  const Details = slots.factory('conversation.session.panel.details');
  slots.registerFactory(
    'conversation.session.panel',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.session.panel'>>) => ({
        hooks: { sections: slots.outlet('conversation.session.panel.section') },
      }),
      function SessionPanel({ activities, environment, presentation, dismissOverlay, useSections, text, t }) {
        const [expanded, setExpanded] = useState(false);
        const sections = useSections((entries) => entries);
        const owner = { presentation, dismissOverlay };
        const folded = !expanded && environment.length > 6;
        let visible = environment;
        if (folded) visible = environment.slice(0, 5);
        let label = t('showLess');
        if (!expanded) label = t('showMore', { count: environment.length - 5 });
        return (
          <aside className="ui-extension-stack" aria-label={t('sessionPanel')}>
            <PanelHeader
              title={t('sessionPanel')}
              actions={
                presentation === 'overlay' && (
                  <IconButton name="close" label={t('close')} onClick={dismissOverlay} />
                )
              }
            />
            <div className="ui-actions">
              {activities
                .filter((activity) => activity.count !== 0)
                .map((activity) => (
                  <span key={activity.id} className="ui-list-row">
                    <Slot
                      name="conversation.session.panel.activity.icon"
                      entryKey={activity.id}
                      fallback={<Icon name="activity" />}
                    />
                    {text(activity.title)} {activity.count}
                  </span>
                ))}
            </div>
            <DisclosureRow
              title={
                <>
                  {t('environment')}
                  <Slot name="conversation.session.panel.section.actions" entryKey="environment" />
                </>
              }
              open
            >
              <div className="ui-extension-stack">
                {visible.map((row) => (
                  <DisclosureRow
                    key={row.id}
                    title={
                      <>
                        {text(row.label)}
                        <span className="ui-truncate">{row.value}</span>
                      </>
                    }
                  >
                    <Details title={text(row.label)} lines={[row.value]} />
                  </DisclosureRow>
                ))}
                {environment.length > 6 && (
                  <Fold
                    expanded={expanded}
                    label={label}
                    name={label + ' · ' + t('environment')}
                    onToggle={() => setExpanded(!expanded)}
                  />
                )}
                <Slot name="conversation.session.panel.environment.row" owner={owner} />
              </div>
            </DisclosureRow>
            {sections.map((entry) => (
              <DisclosureRow
                className="ui-extension-section"
                key={entry.identity}
                title={
                  <>
                    {text(entry.metadata.label)}
                    <Slot name="conversation.session.panel.section.actions" entryKey={entry.identity} />
                  </>
                }
                open
              >
                <div className="ui-extension-section-content">
                  <Slot name="conversation.session.panel.section" only={entry.identity} owner={owner} />
                </div>
              </DisclosureRow>
            ))}
          </aside>
        );
      },
      'extension-hosts',
    ),
    {
      scope: 'session',
      slots: {},
      children: {
        'conversation.session.panel.activity.icon': { kind: 'keyed', scope: 'session' },
        'conversation.session.panel.section': { kind: 'list', scope: 'session' },
        'conversation.session.panel.section.actions': { kind: 'keyed', scope: 'session' },
        'conversation.session.panel.environment.row': { kind: 'list', scope: 'session' },
      },
    },
  );
}
