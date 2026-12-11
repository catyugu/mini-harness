import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps, SlotProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { ActionButton, Button, Field, IconButton, PanelHeader } from '@mini-harness/ui-components';

export function registerConnections(ctx: Context) {
  const slots = ctx.miniSlots;
  slots.registerFactory(
    'settings.remoteConnection',
    function RemoteConnection(props) {
      return (
        <section className="ui-extension-stack">
          <Slot name="settings.remoteConnection.content" owner={props} />
          <Slot name="settings.remoteConnection.extensions" owner={props} />
        </section>
      );
    },
    {
      scope: 'root',
      slots: {},
      children: {
        'settings.remoteConnection.content': { kind: 'single', scope: 'root' },
        'settings.remoteConnection.extensions': { kind: 'list', scope: 'root' },
      },
    },
  );
  slots.register(
    'settings.remoteConnection.content',
    slots.bind(
      (_owner: Observable<SlotProps<'settings.remoteConnection.content'>>) => ({}),
      function RemoteConnectionPanel({
        title,
        status,
        invitation,
        loginLink,
        available,
        pending,
        pairings,
        canApprove,
        notice,
        create,
        cancel,
        reload,
        copyLink,
        decide,
        dismiss,
        close,
        signal,
        text,
        t,
        formatError,
      }) {
        return (
          <>
            <PanelHeader
              title={text(title)}
              description={text(status)}
              actions={<IconButton name="close" label={t('close')} onClick={close} />}
            />
            <fieldset disabled={pending} className="ui-extension-stack">
              <div className="ui-actions">
                <ActionButton
                  icon="refresh"
                  label={t('refresh')}
                  run={() => reload(signal)}
                  signal={signal}
                  failureLabel={formatError}
                />
                {available && (
                  <ActionButton
                    icon="plus"
                    label={t('createInvitation')}
                    run={() => create(signal)}
                    signal={signal}
                    failureLabel={formatError}
                  />
                )}
                {invitation && (
                  <ActionButton
                    icon="close"
                    label={t('cancelInvitation')}
                    run={() => cancel(signal)}
                    signal={signal}
                    failureLabel={formatError}
                  />
                )}
                {loginLink && (
                  <ActionButton
                    icon="copy"
                    label={t('copyLink')}
                    run={() => copyLink(signal)}
                    signal={signal}
                    failureLabel={formatError}
                  />
                )}
              </div>
              {invitation && (
                <Field label={t('invitation')} description={text(invitation.remaining)}>
                  <input name="invitation" readOnly value={invitation.url} />
                </Field>
              )}
              {canApprove &&
                pairings.map((request) => (
                  <div className="ui-list-row" key={request.id}>
                    <code>{request.code}</code>
                    <span className="ui-truncate">{request.origin}</span>
                    <ActionButton
                      icon="check"
                      label={t('allow')}
                      run={() => decide(request.id, 'allow', signal)}
                      signal={signal}
                      failureLabel={formatError}
                    />
                    <ActionButton
                      icon="close"
                      label={t('deny')}
                      run={() => decide(request.id, 'deny', signal)}
                      signal={signal}
                      failureLabel={formatError}
                    />
                  </div>
                ))}
            </fieldset>
            {notice && (
              <div role="status" className="ui-list-row">
                <span>{text(notice)}</span>
                <IconButton name="close" label={t('dismiss')} onClick={dismiss} />
              </div>
            )}
          </>
        );
      },
      'extension-hosts',
    ),
    { priority: -100 },
  );
  slots.registerFactory(
    'connector.account',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'connector.account'>>) => ({}),
      function ConnectorAccount({ account, presentation, actions, signal, text, formatError }) {
        return (
          <section
            className="ui-extension-account"
            data-state={account.state}
            aria-label={text(account.label)}
          >
            {presentation === 'section' && <h4>{text(account.label)}</h4>}
            <span role="status">{text(account.status)}</span>
            {presentation === 'section' && (
              <fieldset className="ui-actions" disabled={account.state === 'pending'}>
                {actions.map((action) => (
                  <fieldset key={action.id} disabled={action.disabled}>
                    <ActionButton
                      icon={action.icon?.fallback ?? 'plugin'}
                      label={text(action.label)}
                      run={() => action.run(signal)}
                      signal={signal}
                      failureLabel={formatError}
                    />
                  </fieldset>
                ))}
              </fieldset>
            )}
          </section>
        );
      },
      'extension-hosts',
    ),
    { scope: 'root', slots: {} },
  );
  slots.registerFactory(
    'connectors.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'connectors.content'>>) => ({}),
      function Connectors({ title, entries, view, setView, open, text, t }) {
        return (
          <section className="ui-extension-stack">
            <PanelHeader
              title={text(title)}
              actions={<Slot name="connectors.actions" owner={{ view, setView }} />}
            />
            {view.kind === 'list' &&
              entries.map((entry) => (
                <Button key={entry.id} variant="quiet" className="ui-list-row" onClick={() => open(entry.id)}>
                  <span>{text(entry.title)}</span>
                  <small>{text(entry.description)}</small>
                  <span>{t(entry.enabled ? 'enabled' : 'disabled')}</span>
                </Button>
              ))}
            {view.kind !== 'list' && (
              <Button variant="quiet" onClick={() => setView({ kind: 'list' })}>
                {t('back')}
              </Button>
            )}
            <Slot name="connectors.custom" owner={{ view, setView }} />
          </section>
        );
      },
      'extension-hosts',
    ),
    {
      scope: 'root',
      slots: {},
      children: {
        'connectors.actions': { kind: 'list', scope: 'root' },
        'connectors.custom': { kind: 'single', scope: 'root' },
      },
    },
  );
}
