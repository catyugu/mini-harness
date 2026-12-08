import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import { browserRequest, data, payload } from '@mini-harness/ui-runtime/http';
import { Button, Icon, confirmAction } from '@mini-harness/ui-components';
import type { ProtocolInfo, ProviderInfo, ProviderModelDefinition } from '../shared/pi-provider.ts';
import { CatalogEditor, DiscoveryDialog, type CatalogDraft } from './catalog-editor.tsx';

export function ProviderEditor({
  ctx,
  available,
  provider,
  protocols,
  signal,
  cancel,
  saved,
}: {
  ctx: Context;
  available: readonly ProviderInfo[];
  provider?: ProviderInfo;
  protocols: readonly ProtocolInfo[];
  signal: AbortSignal;
  cancel(): void;
  saved(id: string, signal: AbortSignal): Promise<void>;
}) {
  const [custom, setCustom] = useState(provider?.custom ?? false);
  const [selected, select] = useState('');
  const builtin = provider ?? available.find(({ id }) => id === selected);
  const draft = custom ? provider : builtin;
  return (
    <EditorForm
      key={custom ? 'custom' : (draft?.id ?? '')}
      ctx={ctx}
      provider={provider}
      selected={draft}
      custom={custom}
      protocols={protocols}
      signal={signal}
      cancel={cancel}
      saved={saved}
      chooser={
        !provider && (
          <>
            <fieldset className="provider-mode ui-row ui-wrap" aria-label="Provider type">
              <label className="ui-button">
                <input
                  type="radio"
                  name="provider-type"
                  checked={!custom}
                  onChange={() => setCustom(false)}
                />
                Built-in provider
              </label>
              <label className="ui-button">
                <input type="radio" name="provider-type" checked={custom} onChange={() => setCustom(true)} />
                Custom API
              </label>
            </fieldset>
            {!custom && (
              <label className="ui-field">
                Provider
                <select autoFocus value={selected} onChange={(event) => select(event.currentTarget.value)}>
                  <option value="">Choose a provider</option>
                  {[...available]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </>
        )
      }
    />
  );
}

function EditorForm({
  ctx,
  provider,
  selected,
  custom,
  protocols,
  signal,
  cancel,
  saved,
  chooser,
}: {
  ctx: Context;
  provider?: ProviderInfo;
  selected?: ProviderInfo;
  custom: boolean;
  protocols: readonly ProtocolInfo[];
  signal: AbortSignal;
  cancel(): void;
  saved(id: string, signal: AbortSignal): Promise<void>;
  chooser: ReactNode;
}) {
  const [endpoint, setEndpoint] = useState(
    custom || selected?.endpointCustomized ? (selected?.baseUrl ?? '') : '',
  );
  const [api, setApi] = useState(selected?.api ?? protocols[0]?.api ?? '');
  const [catalog, setCatalog] = useState<CatalogDraft>(() => ({
    rows: (selected?.models ?? []).map((model, key) => ({ key, model })),
    customized: custom || Boolean(selected?.modelsCustomized),
  }));
  const nextKey = useRef(catalog.rows.length);
  const [pending, setPending] = useState<'save' | 'restore' | 'discover'>();
  const [error, setError] = useState('');
  const [found, setFound] = useState<ProviderModelDefinition[]>();
  const lifetime = useRef<AbortController>(null);
  const form = useRef<HTMLFormElement>(null);
  const options = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const baseUrl = endpoint.trim() || selected?.defaultBaseUrl || '';
  const connection = { baseUrl, api };
  const busy = pending !== undefined || found !== undefined;
  const models = () =>
    catalog.customized
      ? catalog.rows.map(({ model }) => ({
          ...model,
          id: model.id.trim(),
          name: model.name.trim() || model.id.trim(),
        }))
      : undefined;

  function rows(items: readonly ProviderModelDefinition[]) {
    return items.map((model) => ({ key: nextKey.current++, model }));
  }

  async function run(kind: NonNullable<typeof pending>, action: (own: AbortSignal) => Promise<void>) {
    const own = AbortSignal.any([signal, lifetime.current!.signal]);
    if (busy || own.aborted) return;
    setPending(kind);
    setError('');
    try {
      await action(own);
    } catch (failure) {
      if (!own.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!own.aborted) setPending(undefined);
    }
  }

  function field(name: string) {
    return String(new FormData(form.current!).get(name) ?? '').trim();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!custom && !selected) return;
    let definitions = models();
    const key = field('key');
    if (
      !provider &&
      selected &&
      !selected.configured &&
      !key &&
      !endpoint.trim() &&
      definitions === undefined
    ) {
      setError('Enter an API key or customize the provider to add it.');
      return;
    }
    const id = custom ? field('id') : selected!.id;
    const name = field('name');
    void run('save', async (own) => {
      if (
        provider?.custom &&
        provider.api !== api &&
        definitions?.some(
          ({ compat, thinkingLevelMap }) => compat !== undefined || thinkingLevelMap !== undefined,
        )
      ) {
        if (
          !(await confirmAction(
            'Changing API protocol clears model compatibility and thinking-level settings. Other model settings are kept.',
            { title: 'Change API protocol', confirmLabel: 'Save changes', signal: own },
          ))
        )
          return;
        definitions = definitions.map(({ compat: _compat, thinkingLevelMap: _mapping, ...model }) => model);
      }
      const { id: savedId } = await data<{ id: string }>(
        '/providers',
        payload('PUT', {
          id,
          create: custom && !provider,
          name: custom ? name : undefined,
          api: custom ? api : undefined,
          baseUrl: endpoint.trim(),
          key,
          models: definitions,
        }),
      );
      if (!own.aborted) await saved(savedId, own);
    });
  }

  function discover() {
    const input = form.current!.elements.namedItem('endpoint') as HTMLInputElement;
    if (!input.reportValidity()) return;
    const key = field('key');
    void run('discover', async (own) => {
      const result = await browserRequest<ProviderModelDefinition[]>(ctx, '/providers/discovery', {
        ...payload('POST', { ...connection, id: selected?.id, key }),
        signal: own,
      });
      if (own.aborted) return;
      if (!result.length) throw new Error('The endpoint returned no available models.');
      setFound(result);
    });
  }

  function applyDiscovery(picked: readonly ProviderModelDefinition[]) {
    const discovered = new Set(found!.map(({ id }) => id));
    const chosen = new Set(picked.map(({ id }) => id));
    const retained = catalog.rows.filter(
      ({ model }) => !discovered.has(model.id.trim()) || chosen.has(model.id.trim()),
    );
    const existing = new Set(retained.map(({ model }) => model.id.trim()));
    const added = rows(picked.filter(({ id }) => !existing.has(id)));
    if (added.length || retained.length !== catalog.rows.length) {
      setCatalog({ rows: [...retained, ...added], customized: true });
    }
    setFound(undefined);
  }

  const body = (
    <div className="provider-options-body ui-stack">
      <label className="ui-field">
        API endpoint
        <input
          name="endpoint"
          type="url"
          required={custom}
          placeholder={custom ? 'https://api.example.com/v1' : selected?.defaultBaseUrl}
          value={endpoint}
          onChange={(event) => setEndpoint(event.currentTarget.value)}
        />
      </label>
      {custom && (
        <label className="ui-field">
          API protocol
          <select required value={api} onChange={(event) => setApi(event.currentTarget.value)}>
            {protocols.map((protocol) => (
              <option key={protocol.api} value={protocol.api}>
                {protocol.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <CatalogEditor
        catalog={catalog}
        change={setCatalog}
        newRows={rows}
        actions={
          <>
            {!custom && selected && (
              <Button
                variant="quiet"
                onClick={() =>
                  void run('restore', async (own) => {
                    const defaults = await browserRequest<ProviderModelDefinition[]>(
                      ctx,
                      '/providers/' + encodeURIComponent(selected.id) + '/default-models',
                      { signal: own },
                    );
                    if (!own.aborted) setCatalog({ rows: rows(defaults), customized: false });
                  })
                }
              >
                Restore default models
              </Button>
            )}
            {protocols.some((protocol) => protocol.api === api) && (
              <Button variant="quiet" disabled={!baseUrl} onClick={discover}>
                {pending === 'discover' ? 'Fetching models…' : 'Fetch available models'}
              </Button>
            )}
          </>
        }
      />
    </div>
  );

  return (
    <>
      <form
        className="provider-editor ui-stack"
        aria-label={provider ? 'Edit ' + provider.name : 'Add provider'}
        ref={form}
        onSubmit={submit}
      >
        <fieldset className="provider-draft ui-stack" disabled={busy}>
          {chooser}
          {(custom || selected) && (
            <div className="provider-fields ui-stack">
              {custom && (
                <>
                  <label className="ui-field">
                    Provider ID
                    <input
                      name="id"
                      placeholder="my-provider"
                      pattern="[a-z0-9](?:[a-z0-9]|-){0,63}"
                      required
                      defaultValue={selected?.id}
                      readOnly={!!selected}
                    />
                  </label>
                  <label className="ui-field">
                    Display name
                    <input
                      name="name"
                      maxLength={160}
                      placeholder="My Provider"
                      defaultValue={selected?.name}
                    />
                  </label>
                </>
              )}
              {(custom || selected?.canSetKey) && (
                <label className="ui-field">
                  API key
                  <input
                    name="key"
                    type="password"
                    autoComplete="new-password"
                    placeholder={
                      selected?.storedCredential ? 'Leave blank to keep the saved key' : 'Enter API key'
                    }
                  />
                </label>
              )}
              {custom ? (
                body
              ) : (
                <details
                  className="ui-disclosure"
                  ref={options}
                  onInvalid={() => {
                    options.current!.open = true;
                  }}
                >
                  <summary>
                    <Icon name="chevron" />
                    Custom settings
                  </summary>
                  {body}
                </details>
              )}
            </div>
          )}
        </fieldset>
        <p className="form-error" role="alert">
          {error}
        </p>
        <footer className="ui-actions">
          <Button variant="quiet" disabled={pending === 'save'} onClick={cancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || (!custom && !selected)}>
            {provider ? 'Save changes' : 'Create provider'}
          </Button>
        </footer>
      </form>
      {found && (
        <DiscoveryDialog
          models={found}
          existing={new Set(catalog.rows.map(({ model }) => model.id.trim()).filter(Boolean))}
          cancel={() => setFound(undefined)}
          apply={applyDiscovery}
        />
      )}
    </>
  );
}
