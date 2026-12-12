import css from './style.module.css';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { ProviderActions } from './administration.tsx';
import { Input, Button, DisclosureRow, SegmentedControl } from '@mini-harness/ui-primitives';
import type { ProtocolInfo, ProviderInfo, ProviderModelDefinition } from '@mini-harness/models/providers';
import { CatalogEditor, DiscoveryDialog, type CatalogDraft } from './catalog-editor.tsx';
import { en, zh } from './provider-locale.ts';

interface EditorProps {
  actions: ProviderActions;
  t: TranslateNS<'providers'>;
  formatError(error: unknown): string;
  provider: ProviderInfo | undefined;
  protocols: readonly ProtocolInfo[];
  signal: AbortSignal;
  cancel(): void;
  saved(id: string, signal: AbortSignal): Promise<void>;
}

type AddMode = 'catalog' | 'custom';

export function ProviderEditor({
  available,
  ...props
}: EditorProps & {
  available: readonly ProviderInfo[];
}) {
  const { provider, t } = props;
  const [mode, setMode] = useState<AddMode>('catalog');
  const [visited, setVisited] = useState<ReadonlySet<AddMode>>(() => new Set(['catalog']));
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [customBusy, setCustomBusy] = useState(false);
  const [selected, select] = useState<ProviderInfo>();
  const id = useId();
  const choices =
    selected && !available.some(({ entryId }) => entryId === selected.entryId)
      ? [...available, selected]
      : available;

  if (provider) return <EditorForm {...props} selected={provider} custom={provider.custom} />;

  return (
    <div className={css['provider-add-card']!}>
      <SegmentedControl
        id={id}
        label={t('providerType')}
        value={mode}
        options={[
          { value: 'catalog', label: t('builtInProvider') },
          { value: 'custom', label: t('customApi') },
        ]}
        disabled={catalogBusy || customBusy}
        onChange={(next) => {
          setMode(next);
          setVisited((previous) => new Set([...previous, next]));
        }}
      />
      {visited.has('catalog') && (
        <div
          id={`${id}-catalog-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-catalog`}
          hidden={mode !== 'catalog'}
        >
          <EditorForm
            key={selected?.entryId ?? ''}
            {...props}
            selected={selected}
            custom={false}
            onBusyChange={setCatalogBusy}
            chooser={
              <label>
                {t('provider')}
                <select
                  aria-label={t('provider')}
                  value={selected?.entryId ?? ''}
                  autoFocus
                  onChange={(event) =>
                    select(choices.find(({ entryId }) => entryId === event.currentTarget.value))
                  }
                >
                  <option value="">{t('chooseProvider')}</option>
                  {[...choices]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map(({ entryId, name }) => (
                      <option key={entryId} value={entryId}>
                        {name}
                      </option>
                    ))}
                </select>
              </label>
            }
          />
        </div>
      )}
      {visited.has('custom') && (
        <div
          id={`${id}-custom-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-custom`}
          hidden={mode !== 'custom'}
        >
          <EditorForm {...props} selected={undefined} custom onBusyChange={setCustomBusy} />
        </div>
      )}
    </div>
  );
}

function EditorForm({
  actions,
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
  onBusyChange,
}: EditorProps & {
  selected: ProviderInfo | undefined;
  custom: boolean;
  chooser?: ReactNode;
  onBusyChange?(busy: boolean): void;
}) {
  const [customOpen, setCustomOpen] = useState(false);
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
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);
  const validProtocol = protocols.some((protocol) => protocol.api === api);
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
    if (custom ? !validProtocol : !selected) return;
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
    <div
      className={css['provider-options-body']!}
      hidden={!custom && !customOpen}
      onInvalid={() => setCustomOpen(true)}
    >
      <label>
        {t('apiEndpoint')}
        <Input
          name="endpoint"
          type="url"
          required={custom}
          placeholder={custom ? 'https://api.example.com/v1' : selected?.defaultBaseUrl}
          value={endpoint}
          onChange={(event) => setEndpoint(event.currentTarget.value)}
        />
      </label>
      {custom && (
        <label>
          {t('apiProtocol')}
          <select
            aria-label={t('apiProtocol')}
            value={api}
            onChange={(event) => setApi(event.currentTarget.value)}
          >
            {protocols.map(({ api, label }) => (
              <option key={api} value={api}>
                {label}
              </option>
            ))}
          </select>
        </label>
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
                variant="ghost"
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
            {validProtocol && (
              <Button variant="ghost" disabled={!baseUrl} onClick={discover}>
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
        className={css['provider-editor']!}
        aria-label={provider ? t('editProvider', { name: provider.name }) : t('addProvider')}
        ref={form}
        onSubmit={submit}
      >
        <fieldset className={css['provider-draft']!} disabled={busy}>
          {chooser}
          {(custom || selected) && (
            <>
              {custom && (
                <>
                  <label>
                    {t('providerId')}
                    <Input
                      name="id"
                      placeholder="my-provider"
                      pattern="[a-z0-9](?:[a-z0-9]|-){0,63}"
                      required
                      defaultValue={selected?.id}
                      readOnly={!!selected}
                    />
                  </label>
                  <label>
                    {t('displayName')}
                    <Input
                      name="name"
                      maxLength={160}
                      placeholder={t('providerNamePlaceholder')}
                      defaultValue={selected?.name}
                    />
                  </label>
                </>
              )}
              {(custom || selected?.canSetKey) && (
                <label>
                  {t('apiKey')}
                  <Input
                    name="key"
                    type="password"
                    autoComplete="new-password"
                    placeholder={t(selected?.storedCredential ? 'keepSavedKey' : 'enterApiKey')}
                  />
                </label>
              )}
              {!custom && (
                <DisclosureRow
                  title={t('customSettings')}
                  open={customOpen}
                  onToggle={() => setCustomOpen(!customOpen)}
                />
              )}
              {body}
            </>
          )}
        </fieldset>
        <p role="alert">{error !== undefined && formatError(error)}</p>
        <footer>
          <Button variant="ghost" disabled={pending === 'save'} onClick={cancel}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" disabled={busy || (custom ? !validProtocol : !selected)}>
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
