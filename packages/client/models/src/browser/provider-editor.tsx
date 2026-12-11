import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { ProviderOutlets } from './api.ts';
import type { ProviderActions } from './administration.tsx';
import { Button, DisclosureRow, Field, Select } from '@mini-harness/ui-components';
import type { ProtocolInfo, ProviderInfo, ProviderModelDefinition } from '@mini-harness/models/providers';
import { CatalogEditor, DiscoveryDialog, type CatalogDraft } from './catalog-editor.tsx';
import { en, zh } from './provider-locale.ts';

interface EditorProps {
  actions: ProviderActions;
  outlets: ProviderOutlets;
  t: TranslateNS<'providers'>;
  formatError(error: unknown): string;
  provider: ProviderInfo | undefined;
  protocols: readonly ProtocolInfo[];
  signal: AbortSignal;
  cancel(): void;
  saved(id: string, signal: AbortSignal): Promise<void>;
}

export function ProviderEditor({
  available,
  ...props
}: EditorProps & {
  available: readonly ProviderInfo[];
}) {
  const { provider, t } = props;
  const [custom, setCustom] = useState(provider?.custom ?? false);
  const [selected, select] = useState<ProviderInfo>();
  const builtin = provider ?? selected;
  const choices =
    selected && !available.some(({ entryId }) => entryId === selected.entryId)
      ? [...available, selected]
      : available;
  const draft = custom ? provider : builtin;
  return (
    <EditorForm
      key={custom ? 'custom' : (draft?.entryId ?? '')}
      {...props}
      selected={draft}
      custom={custom}
      chooser={
        !provider && (
          <>
            <fieldset className="provider-mode ui-row ui-wrap" aria-label={t('providerType')}>
              <label className="ui-button">
                <input
                  type="radio"
                  name="provider-type"
                  checked={!custom}
                  onChange={() => setCustom(false)}
                />
                {t('builtInProvider')}
              </label>
              <label className="ui-button">
                <input type="radio" name="provider-type" checked={custom} onChange={() => setCustom(true)} />
                {t('customApi')}
              </label>
            </fieldset>
            {!custom && (
              <Field label={t('provider')}>
                <Select
                  autoFocus
                  signal={props.signal}
                  label={t('provider')}
                  value={selected?.entryId ?? ''}
                  onChange={(value) => select(choices.find(({ entryId }) => entryId === value))}
                  options={[
                    { value: '', label: t('chooseProvider') },
                    ...[...choices]
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map(({ entryId, name }) => ({ value: entryId, label: name })),
                  ]}
                />
              </Field>
            )}
          </>
        )
      }
    />
  );
}

function EditorForm({
  actions,
  outlets,
  t,
  formatError,
  provider,
  selected: currentSelection,
  custom,
  protocols,
  signal,
  cancel,
  saved,
  chooser,
}: EditorProps & {
  selected: ProviderInfo | undefined;
  custom: boolean;
  chooser: ReactNode;
}) {
  const [selected] = useState(currentSelection);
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
  const [error, setError] = useState<unknown>();
  const [found, setFound] = useState<ProviderModelDefinition[]>();
  const lifetime = useRef<AbortController>(null);
  const form = useRef<HTMLFormElement>(null);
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
          input: [...model.input],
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
    setError(undefined);
    try {
      await action(own);
    } catch (failure) {
      if (!own.aborted) setError(failure);
    } finally {
      if (!own.aborted) setPending(undefined);
    }
  }

  function value(fields: FormData, name: string) {
    return String(fields.get(name) ?? '').trim();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!custom && !selected) return;
    let definitions = models();
    const fields = new FormData(event.currentTarget);
    const key = value(fields, 'key');
    if (
      !provider &&
      selected &&
      selected.enabled &&
      !selected.configured &&
      !key &&
      !endpoint.trim() &&
      definitions === undefined
    ) {
      setError({ en: en.configureToAdd, zh: zh.configureToAdd });
      return;
    }
    const id = custom ? value(fields, 'id') : selected!.id;
    const name = value(fields, 'name');
    void run('save', async (own) => {
      if (
        selected?.custom &&
        selected.api !== api &&
        definitions?.some(
          ({ compat, thinkingLevelMap }) => compat !== undefined || thinkingLevelMap !== undefined,
        )
      ) {
        if (!(await actions.confirmProtocol(own))) return;
        definitions = definitions.map(({ compat: _compat, thinkingLevelMap: _mapping, ...model }) => model);
      }
      const { id: savedId } = await actions.save(
        {
          id,
          ...(custom && !provider ? { create: true as const } : {}),
          ...(selected ? { entryId: selected.entryId, version: selected.version } : {}),
          ...(custom ? { name, api } : {}),
          baseUrl: endpoint.trim(),
          key,
          ...(definitions === undefined ? {} : { models: definitions }),
        },
        own,
      );
      if (!own.aborted) await saved(savedId, own);
    });
  }

  function discover() {
    const input = form.current!.elements.namedItem('endpoint') as HTMLInputElement;
    if (!input.reportValidity()) return;
    const key = value(new FormData(form.current!), 'key');
    void run('discover', async (own) => {
      const result = await actions.discover(
        { ...connection, ...(selected ? { id: selected.id, entryId: selected.entryId } : {}), key },
        own,
      );
      if (own.aborted) return;
      if (!result.length) {
        setError({ en: en.noDiscoveredModels, zh: zh.noDiscoveredModels });
        return;
      }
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
      <Field label={t('apiEndpoint')}>
        <input
          name="endpoint"
          type="url"
          required={custom}
          placeholder={custom ? 'https://api.example.com/v1' : selected?.defaultBaseUrl}
          value={endpoint}
          onChange={(event) => setEndpoint(event.currentTarget.value)}
        />
      </Field>
      {custom && (
        <Field label={t('apiProtocol')}>
          <Select<string>
            signal={signal}
            label={t('apiProtocol')}
            value={api}
            onChange={setApi}
            options={protocols.map(({ api, label }) => ({ value: api, label }))}
          />
        </Field>
      )}
      <CatalogEditor
        t={t}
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
                    const defaults = await actions.defaults(selected.id, own);
                    if (!own.aborted) setCatalog({ rows: rows(defaults), customized: false });
                  })
                }
              >
                {t('restoreModels')}
              </Button>
            )}
            {protocols.some((protocol) => protocol.api === api) && (
              <Button variant="quiet" disabled={!baseUrl} onClick={discover}>
                {t(pending === 'discover' ? 'fetchingModels' : 'fetchModels')}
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
        aria-label={provider ? t('editProvider', { name: provider.name }) : t('addProvider')}
        ref={form}
        onSubmit={submit}
      >
        <fieldset className="provider-draft ui-stack" disabled={busy}>
          {chooser}
          {(custom || selected) && (
            <div className="provider-fields ui-stack">
              {custom && (
                <>
                  <Field label={t('providerId')}>
                    <input
                      name="id"
                      placeholder="my-provider"
                      pattern="[a-z0-9](?:[a-z0-9]|-){0,63}"
                      required
                      defaultValue={selected?.id}
                      readOnly={!!selected}
                    />
                  </Field>
                  <Field label={t('displayName')}>
                    <input
                      name="name"
                      maxLength={160}
                      placeholder={t('providerNamePlaceholder')}
                      defaultValue={selected?.name}
                    />
                  </Field>
                </>
              )}
              {(custom || selected?.canSetKey) && (
                <Field label={t('apiKey')}>
                  <input
                    name="key"
                    type="password"
                    autoComplete="new-password"
                    placeholder={t(selected?.storedCredential ? 'keepSavedKey' : 'enterApiKey')}
                  />
                </Field>
              )}
              {!provider && selected && (
                <Slot
                  outlet={outlets['provider-card']}
                  entryKey={selected.id}
                  owner={{
                    provider: selected,
                    configured: selected.configured,
                    keyConfigured: selected.storedCredential,
                  }}
                />
              )}
              {custom ? (
                body
              ) : (
                <DisclosureRow
                  title={t('customSettings')}
                  onInvalid={(event) => {
                    event.currentTarget.open = true;
                  }}
                >
                  {body}
                </DisclosureRow>
              )}
            </div>
          )}
        </fieldset>
        <p className="form-error" role="alert">
          {error !== undefined && formatError(error)}
        </p>
        <footer className="ui-actions">
          <Button variant="quiet" disabled={pending === 'save'} onClick={cancel}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !api || (!custom && !selected)}>
            {t(provider ? 'saveChanges' : 'createProvider')}
          </Button>
        </footer>
      </form>
      {found && (
        <DiscoveryDialog
          t={t}
          models={found}
          existing={new Set(catalog.rows.map(({ model }) => model.id.trim()).filter(Boolean))}
          cancel={() => setFound(undefined)}
          apply={applyDiscovery}
        />
      )}
    </>
  );
}
