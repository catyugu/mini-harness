import css from './style.module.css';
import {
  Fragment,
  useId,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { Context } from '@mini-harness/cordis';
import type { ComposerCommand } from '@mini-harness/conversation/client';
import type { TranslateNS } from '@mini-harness/ui-slots';
import { DisclosureRow, MarkdownText, Button } from '@mini-harness/ui-primitives';
import { ToolCard, toolView } from '@mini-harness/ui-tool';
import { createResourceProvider } from '@mini-harness/ui-runtime';
import { createNotifier } from '@mini-harness/ui-runtime';
import { contextRemote } from '../index.ts';
import { Check } from 'typebox/value';
import { ConfigSchema } from '../index.ts';
import { en, zh } from './locale.ts';
import { type ContextSettings, type ContextState, type TokenTotals } from '../index.ts';
import { ContextSettingsForm } from './form.tsx';

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const short = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const percent = (value: number) => number.format(value * 100) + '%';
const tokens = (count: number) => number.format(count) + ' tok';
const seconds = (ms: number) => number.format(ms / 1000) + ' s';
const totalInput = ({ input, cacheRead, cacheWrite = 0 }: TokenTotals) => input + cacheRead + cacheWrite;
const cache = (usage: TokenTotals) =>
  totalInput(usage) ? percent(usage.cacheRead / totalInput(usage)) : '—';

function DefinitionList({ rows }: { rows: readonly [string, string | undefined][] }) {
  return (
    <dl>
      {rows.map(
        ([label, value]) =>
          value !== undefined && (
            <Fragment key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </Fragment>
          ),
      )}
    </dl>
  );
}

function Statistic({
  label,
  caption,
  children,
  title = label,
  className,
}: {
  label: string;
  caption: ReactNode;
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <Button
        variant="ghost"
        size="sm"
        className={css['context-statistic']}
        aria-label={label}
        title={title}
        aria-haspopup="dialog"
        popoverTarget={id}
      >
        {caption}
      </Button>
      <div id={id} className={css['context-details']} popover="auto" role="dialog" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

function usageRows(
  usage: TokenTotals | undefined,
  t: TranslateNS<'context'>,
): [string, string | undefined][] {
  if (!usage) return [[t('usage'), t('unavailable')]];
  return [
    [t('totalUsage'), tokens(totalInput(usage) + usage.output)],
    [t('uncachedInput'), tokens(usage.input)],
    [t('cacheRead'), tokens(usage.cacheRead)],
    [t('cacheWrite'), usage.cacheWrite === undefined ? undefined : tokens(usage.cacheWrite)],
    [t('output'), tokens(usage.output)],
    [t('cacheHit'), cache(usage)],
  ];
}

function ContextOccupancy({ value, t }: { value: ContextState['occupancy']; t: TranslateNS<'context'> }) {
  const estimate = value?.estimated ? '~' : '';
  const show = (count: number) => estimate + tokens(count);
  return (
    <>
      <div className={css['context-bar']} aria-hidden="true" hidden={!value}>
        {value &&
          [value.system, value.tools, value.messages].map((size, index) => (
            <span
              key={index}
              className={css['context-segment-' + index]}
              style={{ flexBasis: percent(Math.min(size / value.window, 1)) }}
            />
          ))}
      </div>
      <DefinitionList
        rows={[
          [t('lastInput'), value ? show(value.total) : t('unavailable')],
          [t('modelWindow'), value ? tokens(value.window) : undefined],
          [t('systemPrompt'), value ? show(value.system) : undefined],
          [t('toolSchemas'), value ? show(value.tools) : undefined],
          [t('messages'), value ? show(value.messages) : undefined],
          [t('inputBudget'), value ? tokens(value.budget) : undefined],
          [t('budgetUsed'), value ? estimate + percent(value.total / value.budget) : undefined],
        ]}
      />
    </>
  );
}

function mountStats(ctx: Context, defaults: () => ContextSettings) {
  const remote = ctx['remote.context-management'];
  const selection = ctx.miniSelection;
  const t = ctx.locale.bind('context');
  const signal = ctx.fiber.signal;
  const drafts = new Map<string, ContextSettings>();
  const { subscribe, notify: publish } = createNotifier(signal, (error) => ctx.logger.error(error));
  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remote.read({ id }, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  ctx.effect(() => selection.subscribe(publish));

  const workspace = () => selection.selectedWorkspace;
  const readDraft = () => drafts.get(workspace() ?? '');
  ctx.on('conversation/draft-options', (workspaceId, options) => {
    const settings = drafts.get(workspaceId);
    if (settings) options.context = settings;
  });
  ctx.on('conversation/created', (workspaceId, options) => {
    if (options.context === drafts.get(workspaceId) && drafts.delete(workspaceId)) publish();
  });
  ctx.miniProjections.register('context-management', {
    sync(_revision, reconnect, id) {
      return resources.invalidate((key) => reconnect || !id || key === id);
    },
  });

  const write = async (
    id: string | undefined,
    workspaceId: string | undefined,
    values: ContextSettings | null,
  ) => {
    if (!id) {
      if (!workspaceId) throw new Error(t('chooseWorkspace'));
      if (values) drafts.set(workspaceId, values);
      else drafts.delete(workspaceId);
      publish();
      return drafts.get(workspaceId) ?? defaults();
    }
    const operation = new AbortController();
    const resource = resources.acquire(id, AbortSignal.any([signal, operation.signal]));
    try {
      await remote.write({ id, settings: values });
      await resource.refresh();
      return (await resource.read()).settings;
    } finally {
      operation.abort();
    }
  };

  ctx.miniSlots.inject('conversation.composer-footer', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer-footer',
        id: 'conversation-statistics',
        inject: (sessionId) => ({ hooks: { state: resources.source(sessionId) } }),
        locale: 'context',
      },
      function ConversationStatistics({ sessionId, useState, t }) {
        const state = useState((value) => value.data);
        if (!sessionId) return null;
        const turns = state?.turns ?? 0;
        const steps = state?.steps ?? 0;
        const { modelMs, toolMs, ttftMs, tokensPerSecond, occupancy, usage: totals } = state ?? {};
        const ratio = occupancy ? occupancy.total / occupancy.window : undefined;
        const run = t('runSummary', { turns, steps });
        const runInfo = (
          <>
            {run}
            <span className={css['context-speed']}>
              {tokensPerSecond ? ' · ' + number.format(tokensPerSecond) + ' tok/s' : ''}
            </span>
          </>
        );
        const usage = totals
          ? t('cacheCaption', {
              tokens: short.format(totalInput(totals) + totals.output),
              cache: cache(totals),
            })
          : '— tok';
        const estimate = occupancy?.estimated ? '~' : '';
        const window = (
          <>
            <span
              className={css['context-ring']}
              aria-hidden="true"
              style={
                {
                  '--context-fill': ratio === undefined ? '0%' : percent(Math.min(1, ratio)),
                } as CSSProperties
              }
            />
            <span>{ratio === undefined ? '—' : t('lastRatio', { ratio: estimate + percent(ratio) })}</span>
          </>
        );
        return (
          <div
            id="contextStatus"
            className={css['context-status']}
            aria-label={t('statistics')}
            style={{ visibility: state ? undefined : 'hidden' }}
          >
            <Statistic label={t('runStatistics')} caption={runInfo}>
              <DefinitionList
                rows={[
                  [t('turns'), String(turns)],
                  [t('steps'), String(steps)],
                  [t('modelTime'), modelMs === undefined ? undefined : seconds(modelMs)],
                  [t('toolTime'), toolMs === undefined ? undefined : seconds(toolMs)],
                  [t('firstToken'), ttftMs === undefined ? undefined : seconds(ttftMs)],
                  [
                    t('outputSpeed'),
                    tokensPerSecond === undefined ? undefined : number.format(tokensPerSecond) + ' tok/s',
                  ],
                ]}
              />
            </Statistic>
            <Statistic label={t('tokenUsage')} caption={usage}>
              <DefinitionList rows={usageRows(totals, t)} />
            </Statistic>
            <Statistic label={t('contextUsage')} title={t('lastWindow')} caption={window}>
              <ContextOccupancy value={occupancy} t={t} />
            </Statistic>
          </div>
        );
      },
    ),
  );

  const compactConversation = async () => {
    const sessionId = selection.getSnapshot().sessionId;
    if (!sessionId) throw new Error(t('openCompact'));
    const visit = ctx.miniSessions.current.signal;
    const { outcome } = await remote.compact({ id: sessionId }, visit);
    if (visit.aborted) return;
    if (outcome !== 'compacted')
      ctx.emit('conversation/feedback', t(outcome === 'cancelled' ? 'compactCancelled' : 'nothingCompact'));
  };

  ctx.miniSlots.inject('conversation.composer', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer',
        id: 'context-settings',
        order: 10,
        inject: (sessionId) => ({
          hooks: {
            state: resources.source(sessionId),
            draft: { getSnapshot: readDraft, subscribe },
            selection,
            composer: ctx.miniComposer,
            models: ctx.miniModels,
            defaults: {
              getSnapshot: defaults,
              subscribe: (listener: () => void) =>
                ctx.miniConfig.resolve('context-management').subscribe(listener),
            },
          },
          write: (workspaceId: string | undefined, values: ContextSettings) =>
            write(sessionId, workspaceId, values),
          restore: (workspaceId: string | undefined) => write(sessionId, workspaceId, null),
        }),
        locale: 'context',
      },
      function ContextSettingsButton({
        signal,
        useState: useContext,
        useDraft,
        useSelection,
        useComposer,
        useDefaults,
        useModels,
        write,
        restore,
        t,
        formatError,
      }) {
        const state = useContext((value) => value.data);
        const draft = useDraft((value) => value);
        const visit = useSelection((value) => value);
        const submitting = useComposer((value) => value.awaitingAcceptance);
        const defaults = useDefaults((value) => value);
        const models = useModels((value) => value);
        const panel = useRef<HTMLDivElement>(null);
        const popoverId = useId();
        const [open, setOpen] = useState(false);
        const id = visit.sessionId;
        useLayoutEffect(() => {
          if (panel.current?.matches(':popover-open')) panel.current.hidePopover();
        }, [visit]);
        const disabled = Boolean(id && !state) || submitting;
        return (
          <div>
            <Button
              icon="settings"
              label={t('contextSettings')}
              disabled={disabled}
              popoverTarget={popoverId}
            />
            <div
              ref={panel}
              id={popoverId}
              className={css['context-details']}
              popover="auto"
              role="dialog"
              aria-label={t('contextSettings')}
              onToggle={({ currentTarget }) => setOpen(currentTarget.matches(':popover-open'))}
            >
              {open && (
                <ContextSettingsForm
                  formatError={formatError}
                  models={models}
                  t={t}
                  initial={state?.settings ?? draft ?? defaults}
                  signal={signal}
                  write={(value) => write(visit.workspaceId, value)}
                  canRestore={Boolean(id ? state?.customized : draft)}
                  restore={() => restore(visit.workspaceId)}
                />
              )}
            </div>
          </div>
        );
      },
    ),
  );

  ctx.miniSlots.inject('conversation.message-footer', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.message-footer',
        id: 'token-usage',
        order: 0,
        inject: (sessionId) => ({ hooks: { state: resources.source(sessionId) } }),
        locale: 'context',
      },
      function UsageFooter({ target, useState, t }) {
        const total = useState((state) =>
          target.type === 'assistant-turn' ? state.data?.assistantUsage[target.messages[0].id] : undefined,
        );
        return total ? (
          <Statistic label={t('turnUsage')} caption={short.format(totalInput(total) + total.output) + ' tok'}>
            <DefinitionList rows={usageRows(total, t)} />
          </Statistic>
        ) : null;
      },
    ),
  );
  ctx.inject(['miniComposer'], (composer) => {
    const compact: ComposerCommand = {
      name: 'compact',
      group: { en: 'Conversation', zh: '对话' },
      description: { en: 'Summarize earlier messages to free context', zh: '总结较早的消息以释放上下文' },
      run: compactConversation,
    };
    composer.miniComposer.command(compact);
  });
}

function setup(ctx: Context) {
  ctx.locale.register('context', { en, zh });
  ctx.miniSlots.inject('conversation.tool-view', () =>
    ctx.miniSlots.register(
      { name: 'conversation.tool-view', key: 'read_context', locale: 'context' },
      function ReadContext(props) {
        const args = toolView(props).arguments as Record<string, unknown> | undefined;
        const preview = typeof args?.entry === 'string' ? args.entry : undefined;
        return <ToolCard {...props} preview={preview} />;
      },
    ),
  );

  ctx.miniSlots.inject('conversation.record', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.record',
        key: 'context-management:compacting',
        metadata: { placement: 'standalone' },
        locale: 'context',
      },
      function Compacting({ record, t }) {
        const [now, setNow] = useState(Date.now);
        useEffect(() => {
          const timer = window.setInterval(() => setNow(Date.now()), 1000);
          return () => window.clearInterval(timer);
        }, []);
        const startedAt = record.content;
        const elapsed = typeof startedAt === 'number' ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
        return (
          <DisclosureRow
            title={t('compacting')}
            running
            open={false}
            expandable={false}
            onToggle={() => {}}
            headerAccessory={<time>{t('elapsed', { seconds: elapsed })}</time>}
          />
        );
      },
    ),
  );
  ctx.miniSlots.inject('conversation.record', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.record',
        key: 'context-management:checkpoint',
        metadata: { placement: 'standalone' },
        inject: () => ({}),
        locale: 'context',
      },
      function Checkpoint({ record, t }) {
        const [open, setOpen] = useState(false);
        const labels = useMemo(
          () => ({
            code: t('code'),
            copy: t('copy'),
            copied: t('copied'),
            copyUnavailable: t('copyUnavailable'),
            table: t('markdownTable'),
          }),
          [t],
        );
        const content = record.content;
        if (typeof content !== 'string') throw new Error('Invalid checkpoint summary');
        return (
          <DisclosureRow title={t('checkpoint')} open={open} onToggle={() => setOpen(!open)}>
            <MarkdownText text={content} labels={labels} />
          </DisclosureRow>
        );
      },
    ),
  );
  ctx.inject(
    {
      'remote.context-management': contextRemote,
      miniSessions: null,
      miniModels: null,
      miniProjections: null,
      miniSelection: null,
      miniComposer: null,
      miniConfig: null,
    },
    (stats) => {
      const config = stats.miniConfig.resolve('context-management');
      mountStats(stats, () => {
        const value = config.getSnapshot()?.config;
        if (!Check(ConfigSchema, value)) throw new Error('Context configuration is unavailable');
        return value;
      });
    },
  );
}

export default { inject: ['miniSlots', 'locale'], apply: setup };
