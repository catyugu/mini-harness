import './style.css';
import './form.css';
import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ComposerCommand } from '@mini-harness/client-conversation/browser/composer-api';
import type {
  MessageFooterContext,
  RecordViewProps,
} from '@mini-harness/client-conversation/browser/history-api';
import type { SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { Icon, IconButton, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import type { MountMarkdown } from '@mini-harness/ui-markdown';
import { contextEndpoints } from '@mini-harness/context-management/endpoints';
import { Check } from 'typebox/value';
import { ConfigSchema } from '@mini-harness/context-management/config';
import { en, zh } from './locale.ts';
import {
  type ContextSettings,
  type ContextState,
  type TokenTotals,
} from '@mini-harness/context-management/state';
import { ContextSettingsForm } from './form.tsx';

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const short = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const percent = (value: number) => number.format(value * 100) + '%';
const tokens = (count: number) => number.format(count) + ' tok';
const seconds = (ms: number) => number.format(ms / 1000) + ' s';
const totalInput = ({ input, cacheRead, cacheWrite = 0 }: TokenTotals) => input + cacheRead + cacheWrite;
const cache = (usage: TokenTotals) =>
  totalInput(usage) ? percent(usage.cacheRead / totalInput(usage)) : '—';

const detailsPlacement: FloatingOptions = { width: 340, prefer: 'above', maxHeight: 510 };
const settingsPlacement: FloatingOptions = { width: 300, prefer: 'above' };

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
  signal,
  title = label,
  className,
}: {
  label: string;
  caption: ReactNode;
  children: ReactNode;
  signal: AbortSignal;
  title?: string;
  className?: string;
}) {
  const { trigger, panel, isOpen, hide, show } = usePopover(signal, detailsPlacement);
  return (
    <div className={className}>
      <button
        ref={trigger}
        type="button"
        className="context-statistic link-button"
        aria-label={label}
        title={title}
        aria-haspopup="dialog"
        onClick={() => (isOpen() ? hide() : show())}
      >
        {caption}
      </button>
      <div ref={panel} className="ui-popover context-details" popover="auto" role="dialog" aria-label={label}>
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
      <div className="context-bar" aria-hidden="true" hidden={!value}>
        {value &&
          [value.system, value.tools, value.messages].map((size, index) => (
            <span
              key={index}
              className={'context-segment-' + index}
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
  const selection = ctx.miniSelection;
  const current = ctx.miniSessions.current;
  const t = ctx.locale.bind('context');
  const signal = ctx.fiber.signal;
  const drafts = new Map<string, ContextSettings>();
  const listeners = new Set<() => void>();
  const publish = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, contextEndpoints.read, { id }, signal),
    },
    signal,
    (error) => ctx.logger.error(error),
  );
  const resource = resources.follow(current.identity, signal);
  ctx.effect(() => resource.subscribe(publish));
  ctx.effect(() => selection.subscribe(publish));
  ctx.effect(() => () => resources.dispose());
  const workspace = () => selection.selectedWorkspace;
  const active = () => current.identity.getSnapshot();
  const readDraft = () => drafts.get(workspace() ?? '');
  const currentSettings = () => resource.getSnapshot().data?.settings ?? readDraft() ?? defaults();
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

  const write = async (values: ContextSettings | null) => {
    const id = active();
    if (!id) {
      const key = workspace();
      if (!key) throw new Error(t('chooseWorkspace'));
      if (values) drafts.set(key, values);
      else drafts.delete(key);
      publish();
      return currentSettings();
    }
    await remoteCall(ctx, contextEndpoints.write, { id, settings: values });
    await resources.invalidate((key) => key === id);
    return currentSettings();
  };

  const source = { getSnapshot: () => resource.getSnapshot().data, subscribe };
  const Statistics = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { state: source, selection } }),
    function ConversationStatistics({ signal, useState, useSelection, t }) {
      const state = useState((value) => value);
      const id = useSelection((value) => value.sessionId);
      if (!id) return null;
      const turns = state?.turns ?? 0;
      const steps = state?.steps ?? 0;
      const { modelMs, toolMs, ttftMs, tokensPerSecond, occupancy, usage: totals } = state ?? {};
      const ratio = occupancy ? occupancy.total / occupancy.window : undefined;
      const run = t('runSummary', { turns, steps });
      const runInfo = (
        <>
          {run}
          <span className="context-speed">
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
            className="context-ring"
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
          className="context-status"
          aria-label={t('statistics')}
          style={{ visibility: state ? undefined : 'hidden' }}
        >
          <Statistic label={t('runStatistics')} caption={runInfo} signal={signal}>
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
          <Statistic label={t('tokenUsage')} caption={usage} signal={signal}>
            <DefinitionList rows={usageRows(totals, t)} />
          </Statistic>
          <Statistic label={t('contextUsage')} title={t('lastWindow')} caption={window} signal={signal}>
            <ContextOccupancy value={occupancy} t={t} />
          </Statistic>
        </div>
      );
    },
    'context',
  );
  ctx.miniSlots.register('conversation.composer-footer', Statistics, { key: 'conversation-statistics' });

  const compactConversation = async () => {
    const sessionId = active();
    if (!sessionId) throw new Error(t('openCompact'));
    const visit = ctx.miniSessions.current.signal;
    const { compacted } = await remoteCall(ctx, contextEndpoints.compact, { id: sessionId }, visit);
    if (!compacted && !visit.aborted) ctx.emit('conversation/feedback', t('nothingCompact'));
  };

  const picker = ctx.miniSlots.outlet('models.picker');
  const ButtonView = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: {
        state: source,
        draft: { getSnapshot: readDraft, subscribe },
        selection,
        session: current,
        composer: ctx.miniComposer,
        defaults: {
          getSnapshot: defaults,
          subscribe: (listener: () => void) =>
            ctx.miniConfig.resolve('context-management').subscribe(listener),
        },
      },
      picker,
      write,
      restore: async () => {
        await write(null);
        return currentSettings();
      },
    }),
    function ContextSettingsButton({
      signal,
      useState: useContext,
      useDraft,
      useSelection,
      useSession,
      useComposer,
      useDefaults,
      picker,
      write,
      restore,
      t,
      formatError,
    }) {
      const state = useContext((value) => value);
      const draft = useDraft((value) => value);
      const visit = useSelection((value) => value);
      const status = useSession((value) => value?.connection);
      const submitting = useComposer((value) => value.awaitingAcceptance);
      const defaults = useDefaults((value) => value);
      const { trigger, panel, isOpen, hide, show } = usePopover(signal, settingsPlacement);
      const [open, setOpen] = useState(false);
      const id = visit.sessionId;
      useLayoutEffect(hide, [visit]);
      const disabled = Boolean(id && !state) || status === 'loading' || submitting;
      return (
        <div>
          <IconButton
            ref={trigger}
            name="settings"
            label={t('contextSettings')}
            disabled={disabled}
            onClick={() => (isOpen() ? hide() : show())}
          />
          <div
            ref={panel}
            className="ui-popover context-details"
            popover="auto"
            role="dialog"
            aria-label={t('contextSettings')}
            onToggle={({ currentTarget }) => setOpen(currentTarget.matches(':popover-open'))}
          >
            {open && (
              <ContextSettingsForm
                formatError={formatError}
                picker={picker}
                t={t}
                initial={state?.settings ?? draft ?? defaults}
                signal={signal}
                write={write}
                canRestore={Boolean(id ? state?.customized : draft)}
                restore={restore}
              />
            )}
          </div>
        </div>
      );
    },
    'context',
  );
  ctx.miniSlots.register('conversation.composer', ButtonView, {
    key: 'context-settings',
    order: 10,
    children: ['models.picker'],
  });

  const Footer = ctx.miniSlots.bind(
    (_owner: MessageFooterContext) => ({ hooks: { state: source, selection } }),
    function UsageFooter({ sessionId, target, signal, useState, useSelection, t }) {
      const active = useSelection((value) => value.sessionId);
      const total = useState((state) =>
        target.type === 'assistant-turn' && sessionId === active
          ? state?.assistantUsage[target.messages[0].id]
          : undefined,
      );
      return total ? (
        <Statistic
          className="turn-usage"
          label={t('turnUsage')}
          signal={signal}
          caption={short.format(totalInput(total) + total.output) + ' tok'}
        >
          <DefinitionList rows={usageRows(total, t)} />
        </Statistic>
      ) : null;
    },
    'context',
  );
  ctx.miniSlots.register('conversation.message-footer', Footer, { key: 'token-usage', order: 0 });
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
  const Checkpoint = ctx.miniSlots.bind(
    (_owner: RecordViewProps): { mountMarkdown: MountMarkdown } => ({
      mountMarkdown: ctx.miniMarkdown.mount,
    }),
    function Checkpoint({ record, t, mountMarkdown }) {
      const body = useRef<HTMLDivElement>(null);
      const content = record.content;
      if (typeof content !== 'string') throw new Error('Invalid checkpoint summary');
      useLayoutEffect(() => {
        const lifetime = new AbortController();
        mountMarkdown(body.current!, lifetime.signal).render(content);
        return () => lifetime.abort();
      }, [content, mountMarkdown]);
      return (
        <details className="ui-record ui-disclosure">
          <summary>
            <Icon name="chevron" />
            <span className="ui-record-label">{t('checkpoint')}</span>
          </summary>
          <div className="ui-record-body" ref={body} />
        </details>
      );
    },
    'context',
  );
  ctx.miniSlots.register('conversation.record', Checkpoint, {
    key: 'context-management:checkpoint',
    metadata: { placement: 'standalone' },
  });
  ctx.inject(
    ['miniSessions', 'miniModels', 'miniProjections', 'miniSelection', 'miniComposer', 'miniConfig'],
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
export default { inject: ['miniSlots', 'miniMarkdown', 'locale'], apply: setup };
