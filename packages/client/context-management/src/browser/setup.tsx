import './style.css';
import { Fragment, useState, type CSSProperties, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ComposerViewProps } from '@mini-harness/client-conversation/browser/composer-api';
import type { RecordViewProps } from '@mini-harness/client-conversation/browser/history-api';
import type { SlotViewProps, SlotProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { DisclosureRow, IconButton, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import type {} from '@mini-harness/ui-markdown';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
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

function mountStats(ctx: Context) {
  const t = ctx.locale.bind('context');
  const drafts = new Map<string, ContextSettings>();
  const { subscribe, notify: publish } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const config = ctx.miniConfig.resolve('context-management');
  const defaults = {
    getSnapshot() {
      const value = config.getSnapshot()?.config;
      if (!Check(ConfigSchema, value)) throw new Error('Context configuration is unavailable');
      return value;
    },
    subscribe: config.subscribe,
  };
  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, contextEndpoints.read, { id }, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  function context(owner: Observable<SlotViewProps>, signal: AbortSignal) {
    const resource = resources.follow(
      {
        getSnapshot: () => {
          const { scope } = owner.getSnapshot();
          return scope.kind === 'session' ? scope.sessionId : undefined;
        },
        subscribe: owner.subscribe,
      },
      signal,
    );
    return {
      getSnapshot: () => resource.getSnapshot().data,
      subscribe: resource.subscribe,
      read: resource.read,
      refresh: resource.refresh,
    };
  }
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

  const Statistics = ctx.miniSlots.bind(
    (owner: Observable<SlotProps<'conversation.composer.dock'>>, signal) => ({
      hooks: { state: context(owner, signal) },
    }),
    function ConversationStatistics({ signal, scope, useState, t }) {
      const state = useState((value) => value);
      if (scope.kind !== 'session') return null;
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
  ctx.miniSlots.register('conversation.composer.dock', Statistics, { id: 'context-statistics' });

  const compactConversation = async () => {
    const form =
      document.activeElement?.closest<HTMLFormElement>('form.composer') ??
      Array.from(document.querySelectorAll<HTMLFormElement>('form.composer')).find((form) =>
        form.checkVisibility(),
      );
    const sessionId = form?.dataset.sessionId;
    if (!sessionId) throw new Error(t('openCompact'));
    const { compacted } = await remoteCall(
      ctx,
      contextEndpoints.compact,
      { id: sessionId },
      ctx.fiber.signal,
    );
    if (!compacted && !ctx.fiber.signal.aborted) ctx.emit('conversation/feedback', t('nothingCompact'));
  };

  const ButtonView = ctx.miniSlots.bind(
    (owner: Observable<ComposerViewProps>, signal) => {
      const state = context(owner, signal);
      const { scope, workspaceId } = owner.getSnapshot();
      const readDraft = () => drafts.get(owner.getSnapshot().workspaceId ?? '');
      const write = async (values: ContextSettings | null) => {
        const { scope, workspaceId } = owner.getSnapshot();
        if (scope.kind === 'root') {
          if (!workspaceId) throw new Error(t('chooseWorkspace'));
          if (values) drafts.set(workspaceId, values);
          else drafts.delete(workspaceId);
          publish();
          return readDraft() ?? defaults.getSnapshot();
        }
        await remoteCall(ctx, contextEndpoints.write, { id: scope.sessionId, settings: values }, signal);
        await state.refresh();
        return (await state.read())!.settings;
      };
      return {
        hooks: {
          state,
          draft: { getSnapshot: readDraft, subscribe },
          composer: ctx.miniComposer.forScope(scope, signal, workspaceId),
          defaults,
        },
        Picker: ctx.miniSlots.factory('models.picker'),
        write,
        restore: () => write(null),
      };
    },
    function ContextSettingsButton({
      signal,
      scope,
      useState: useContext,
      useDraft,
      useComposer,
      useDefaults,
      Picker,
      write,
      restore,
      t,
      formatError,
    }) {
      const state = useContext((value) => value);
      const draft = useDraft((value) => value);
      const submitting = useComposer((value) => value.awaitingAcceptance);
      const defaults = useDefaults((value) => value);
      const { trigger, panel, isOpen, hide, show } = usePopover(signal, settingsPlacement);
      const [open, setOpen] = useState(false);
      const disabled = (scope.kind === 'session' && !state) || submitting;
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
                Picker={Picker}
                t={t}
                initial={state?.settings ?? draft ?? defaults}
                signal={signal}
                write={write}
                canRestore={Boolean(scope.kind === 'session' ? state?.customized : draft)}
                restore={restore}
              />
            )}
          </div>
        </div>
      );
    },
    'context',
  );
  ctx.miniSlots.register('conversation.input.left', ButtonView, {
    id: 'context-settings',
    order: 10,
  });

  const Footer = ctx.miniSlots.bind(
    (owner: Observable<SlotProps<'conversation.chat.turnTail'>>, signal) => ({
      hooks: { state: context(owner, signal) },
    }),
    function UsageFooter({ target, signal, useState, t }) {
      const total = useState((state) =>
        target.type === 'assistant-turn' ? state?.assistantUsage[target.messages[0].id] : undefined,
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
  ctx.miniSlots.register('conversation.chat.turnTail', Footer, { id: 'token-usage', order: 0 });
  ctx.miniComposer.command({
    name: 'compact',
    group: { en: 'Conversation', zh: '对话' },
    description: { en: 'Summarize earlier messages to free context', zh: '总结较早的消息以释放上下文' },
    run: compactConversation,
  });
}

function setup(ctx: Context) {
  ctx.locale.register('context', { en, zh });
  const Checkpoint = ctx.miniSlots.bind(
    (_owner: Observable<RecordViewProps>) => ({ Markdown: ctx.miniMarkdown.View }),
    function Checkpoint({ record, t, Markdown }) {
      const content = record.content;
      if (typeof content !== 'string') throw new Error('Invalid checkpoint summary');
      return (
        <DisclosureRow
          className="ui-record"
          title={<span className="ui-record-label">{t('checkpoint')}</span>}
        >
          <Markdown className="ui-record-body" text={content} />
        </DisclosureRow>
      );
    },
    'context',
  );
  ctx.miniSlots.register('conversation.record', Checkpoint, {
    key: 'context-management:checkpoint',
    metadata: { placement: 'standalone' },
  });
  ctx.inject(['miniProjections', 'miniComposer', 'miniConfig'], mountStats);
}
export default { inject: ['miniSlots', 'miniMarkdown', 'locale'], apply: setup };
