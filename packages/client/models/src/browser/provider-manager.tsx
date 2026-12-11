import { useLayoutEffect, useRef, useState } from 'react';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { ProviderActions } from './administration.tsx';
import { Button, Icon, IconButton, PanelHeader } from '@mini-harness/ui-components';
import type { ProviderInfo, ProtocolInfo } from '@mini-harness/models/providers';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { ProviderOutlets } from './api.ts';
import { ProviderEditor } from './provider-editor.tsx';

const removable = (provider: ProviderInfo) =>
  provider.custom || provider.storedCredential || provider.endpointCustomized || provider.modelsCustomized;
const listed = (provider: ProviderInfo) => provider.enabled && (provider.configured || removable(provider));

function providerStatus(provider: ProviderInfo, t: TranslateNS<'providers'>) {
  if (provider.configured) return t('modelCount', { count: provider.models.length });
  return t(provider.canSetKey ? 'apiKeyNeeded' : 'authenticationRequired');
}

export function ProviderManager({
  actions,
  outlets,
  t,
  formatError,
  snapshot: { providers, protocols },
  signal,
}: {
  actions: ProviderActions;
  outlets: ProviderOutlets;
  t: TranslateNS<'providers'>;
  formatError(error: unknown): string;
  snapshot: { providers: ProviderInfo[]; protocols: ProtocolInfo[] };
  signal: AbortSignal;
}) {
  const [editing, setEditing] = useState<string>();
  const [apiKey, useApiKey] = useState(false);
  const [status, setStatus] = useState<
    { key: 'providerSaved' | 'providerRemoved'; refreshError?: unknown } | { error: unknown }
  >();
  const [removing, setRemoving] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<string | undefined>(undefined);
  const visible = providers
    .filter((provider) => provider.entryId === editing || listed(provider))
    .sort((a, b) => a.name.localeCompare(b.name));

  useLayoutEffect(() => {
    if (editing !== undefined || focus.current === undefined) return;
    root.current
      ?.querySelector<HTMLButtonElement>(
        focus.current ? '[data-provider="' + CSS.escape(focus.current) + '"]' : '[data-add-provider]',
      )
      ?.focus();
    focus.current = undefined;
  }, [editing]);

  function finish(id = '') {
    focus.current = id;
    setEditing(undefined);
    useApiKey(false);
  }

  async function refresh(key: 'providerSaved' | 'providerRemoved') {
    setStatus({ key });
    try {
      await actions.refresh();
    } catch (error) {
      if (!signal.aborted) setStatus({ key, refreshError: error });
    }
  }

  async function remove(provider: ProviderInfo) {
    setRemoving(provider.entryId);
    try {
      if (!(await actions.remove(provider, signal))) return;
      await refresh('providerRemoved');
      root.current?.querySelector<HTMLButtonElement>('[data-add-provider]')?.focus();
    } catch (error) {
      if (!signal.aborted) setStatus({ error });
    } finally {
      setRemoving(undefined);
    }
  }

  function editor(provider?: ProviderInfo) {
    const form = (
      <ProviderEditor
        actions={actions}
        outlets={outlets}
        t={t}
        formatError={formatError}
        provider={provider}
        available={providers.filter((item) => !listed(item))}
        protocols={protocols}
        signal={signal}
        cancel={() => finish(provider?.entryId)}
        saved={async (_id, own) => {
          await refresh('providerSaved');
          if (!own.aborted) finish(provider?.entryId);
        }}
      />
    );
    return provider || apiKey ? (
      form
    ) : (
      <Slot
        outlet={outlets['sign-in']}
        fallback={form}
        owner={{
          useApiKey: () => useApiKey(true),
          complete: () => {
            void refresh('providerSaved').then(() => {
              if (!signal.aborted) finish();
            });
          },
        }}
      />
    );
  }

  return (
    <div className="model-settings" ref={root}>
      <div className="provider-list ui-stack">
        {visible.map((provider) => (
          <article className="ui-card provider-card" key={provider.entryId}>
            <PanelHeader
              className="provider-row"
              title={provider.name}
              description={providerStatus(provider, t)}
              actions={
                <>
                  <Button
                    variant="quiet"
                    aria-label={t('editProvider', { name: provider.name })}
                    data-provider={provider.entryId}
                    disabled={editing !== undefined || removing !== undefined}
                    onClick={() => {
                      setStatus(undefined);
                      setEditing(provider.entryId);
                    }}
                  >
                    {t('edit')}
                  </Button>
                  {removable(provider) && (
                    <IconButton
                      name="trash"
                      label={t('removeNamed', { name: provider.name })}
                      disabled={editing !== undefined || removing !== undefined}
                      onClick={() => void remove(provider)}
                    />
                  )}
                </>
              }
            />
            <Slot
              outlet={outlets['provider-card']}
              entryKey={provider.id}
              owner={{ provider, configured: provider.configured, keyConfigured: provider.storedCredential }}
            />
            {editing === provider.entryId && editor(provider)}
          </article>
        ))}
        {!visible.length && <p className="hint">{t('emptyProviders')}</p>}
      </div>
      <div className="provider-add">
        {editing === undefined && (
          <Button
            variant="quiet"
            data-add-provider
            disabled={removing !== undefined}
            onClick={() => {
              setStatus(undefined);
              setEditing('');
            }}
          >
            <Icon name="plus" />
            {t('addProvider')}
          </Button>
        )}
        {editing === '' && editor()}
      </div>
      <Slot outlet={outlets.footer} />
      <p className="hint provider-status" role="status">
        {status &&
          ('error' in status ? (
            formatError(status.error)
          ) : (
            <>
              {t(status.key)}
              {'refreshError' in status &&
                ' ' + t('refreshFailed', { error: formatError(status.refreshError) })}
            </>
          ))}
      </p>
    </div>
  );
}
