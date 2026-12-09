import { useLayoutEffect, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import { data, payload } from '@mini-harness/ui-runtime/http';
import { Button, Icon, IconButton } from '@mini-harness/ui-components';
import type { ProviderInfo, ProtocolInfo } from '@mini-harness/models/pi-provider';
import { ProviderEditor } from './provider-editor.tsx';

const removable = (provider: ProviderInfo) =>
  provider.custom || provider.storedCredential || provider.endpointCustomized || provider.modelsCustomized;
const listed = (provider: ProviderInfo) => provider.configured || removable(provider);

function providerStatus(provider: ProviderInfo) {
  if (provider.configured)
    return provider.models.length + (provider.models.length === 1 ? ' model' : ' models');
  return provider.canSetKey ? 'API key needed' : 'Authentication required';
}

export function ProviderManager({
  confirm,
  refreshModels,
  snapshot: { providers, protocols },
  signal,
}: {
  confirm: Context['miniDialogs']['confirm'];
  refreshModels(): Promise<void>;
  snapshot: { providers: ProviderInfo[]; protocols: ProtocolInfo[] };
  signal: AbortSignal;
}) {
  const [editing, setEditing] = useState<string>();
  const [status, setStatus] = useState('');
  const [removing, setRemoving] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<string | undefined>(undefined);
  const visible = providers.filter(listed).sort((a, b) => a.name.localeCompare(b.name));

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
  }

  async function refresh(message: string) {
    setStatus(message);
    try {
      await refreshModels();
    } catch (error) {
      if (!signal.aborted)
        setStatus(
          message + ' Could not refresh models: ' + String(error instanceof Error ? error.message : error),
        );
    }
  }

  async function remove(provider: ProviderInfo) {
    if (
      !(await confirm(
        provider.custom
          ? 'Remove ' + provider.name + ' and its model catalog?'
          : 'Clear saved settings and credentials for ' + provider.name + '?',
        { title: 'Remove provider', confirmLabel: 'Remove', signal },
      ))
    )
      return;
    setRemoving(provider.id);
    try {
      await data('/providers', payload('DELETE', { id: provider.id }));
      await refresh('Provider removed.');
      root.current?.querySelector<HTMLButtonElement>('[data-add-provider]')?.focus();
    } catch (error) {
      if (!signal.aborted) setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setRemoving(undefined);
    }
  }

  function editor(provider?: ProviderInfo) {
    return (
      <ProviderEditor
        confirm={confirm}
        provider={provider}
        available={providers.filter((item) => !listed(item))}
        protocols={protocols}
        signal={signal}
        cancel={() => finish(provider?.id)}
        saved={async (id, own) => {
          await refresh('Provider saved.');
          if (!own.aborted) finish(id);
        }}
      />
    );
  }

  return (
    <div className="model-settings" ref={root}>
      <div className="provider-list ui-stack">
        {visible.map((provider) => (
          <article className="ui-card provider-card" key={provider.id}>
            <div className="provider-row ui-row">
              <div>
                <strong>{provider.name}</strong>
                <small className="provider-state">{providerStatus(provider)}</small>
              </div>
              <div className="ui-actions">
                <Button
                  variant="quiet"
                  aria-label={'Edit ' + provider.name}
                  data-provider={provider.id}
                  disabled={editing !== undefined || removing !== undefined}
                  onClick={() => {
                    setStatus('');
                    setEditing(provider.id);
                  }}
                >
                  Edit
                </Button>
                {removable(provider) && (
                  <IconButton
                    name="trash"
                    label={'Remove ' + provider.name}
                    disabled={editing !== undefined || removing !== undefined}
                    onClick={() => void remove(provider)}
                  />
                )}
              </div>
            </div>
            {editing === provider.id && editor(provider)}
          </article>
        ))}
        {!visible.length && (
          <p className="hint">Add a provider to make its models available in the composer.</p>
        )}
      </div>
      <div className="provider-add">
        {editing === undefined && (
          <Button
            variant="quiet"
            data-add-provider
            disabled={removing !== undefined}
            onClick={() => {
              setStatus('');
              setEditing('');
            }}
          >
            <Icon name="plus" />
            Add provider
          </Button>
        )}
        {editing === '' && editor()}
      </div>
      <p className="hint provider-status" role="status">
        {status}
      </p>
    </div>
  );
}
