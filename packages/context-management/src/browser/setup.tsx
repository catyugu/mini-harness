import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ComposerCommand } from '@mini-harness/conversation/browser/composer-api';
import type { RunProjection } from '@mini-harness/conversation/browser/run-projection-api';
import type {} from '@mini-harness/ui-slots/browser/api';
import type { SettingsContribution } from '@mini-harness/settings/browser/api';
import type { BrowserProjection } from '@mini-harness/ui-runtime/projection-api';
import { Icon, IconButton, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import { renderMarkdown } from '@mini-harness/ui-markdown';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import {
  defaultContextSettings,
  type ContextSettings,
  type ContextState,
  type TokenTotals,
} from '../shared/state.ts';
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

function usageRows(usage?: TokenTotals): [string, string | undefined][] {
  return usage
    ? [
        ['Total usage', tokens(totalInput(usage) + usage.output)],
        ['Uncached input', tokens(usage.input)],
        ['Cache read', tokens(usage.cacheRead)],
        ['Cache write', usage.cacheWrite === undefined ? undefined : tokens(usage.cacheWrite)],
        ['Output', tokens(usage.output)],
        ['Input cache hit rate', cache(usage)],
      ]
    : [['Usage', 'Unavailable']];
}

function ContextOccupancy({ value }: { value: ContextState['occupancy'] }) {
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
          ['Last measured input', value ? show(value.total) : 'Unavailable'],
          ['Model window', value ? tokens(value.window) : undefined],
          ['System prompt', value ? show(value.system) : undefined],
          ['Tool schemas', value ? show(value.tools) : undefined],
          ['Messages', value ? show(value.messages) : undefined],
          ['Input budget', value ? tokens(value.budget) : undefined],
          ['Input budget used', value ? estimate + percent(value.total / value.budget) : undefined],
        ]}
      />
    </>
  );
}

function profileSettings(ctx: Context) {
  return ctx.fiber.effectiveConfig as ContextSettings;
}

function mountStats(ctx: Context, defaults: () => ContextSettings) {
  const selection = ctx.miniSelection;
  const runs: RunProjection = ctx.miniRunProjection;
  const signal = ctx.fiber.signal;
  const updates = new EventTarget();
  const drafts = new Map<string, ContextSettings>();
  const workspace = () => selection.selectedWorkspace;
  let state: ContextState | undefined;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/context';
  const publish = () => updates.dispatchEvent(new Event('change'));
  const subscribe = (listener: () => void) => {
    updates.addEventListener('change', listener);
    return () => updates.removeEventListener('change', listener);
  };
  const readState = () => state;
  const active = () => selection.activeConversation;
  const subscribeSelection = (listener: () => void) => ctx.on('selection/changed', listener);
  const subscribeRun = (listener: () => void) => runs.subscribe(['status'], listener);
  const subscribeComposer = (listener: () => void) => ctx.on('composer/changed', listener);
  const readDraft = () => {
    const key = workspace();
    return key ? drafts.get(key) : undefined;
  };
  const currentSettings = () => state?.settings ?? readDraft() ?? defaults();
  let refresh = visitRefresh();

  function visitRefresh() {
    const id = active();
    const request = AbortSignal.any([selection.signal, signal]);
    let inFlight: Promise<void> | undefined;
    let queued = false;
    return async () => {
      if (!id || request.aborted) return;
      queued = true;
      inFlight ??= (async () => {
        while (queued && !request.aborted) {
          queued = false;
          try {
            const data = await browserRequest<ContextState>(ctx, path(id), { signal: request });
            if (request.aborted) return;
            state = data;
            publish();
          } catch (error) {
            if (!request.aborted) console.error('Could not load context statistics', error);
          }
        }
      })().finally(() => {
        inFlight = undefined;
      });
      await inFlight;
    };
  }

  ctx.on('selection/changed', () => {
    refresh = visitRefresh();
    state = undefined;
    publish();
    void refresh();
  });
  ctx.on('conversation/draft-options', (workspaceId, options) => {
    const settings = drafts.get(workspaceId);
    if (settings) options.context = settings;
  });
  ctx.on('conversation/created', (workspaceId, options) => {
    if (options.context === drafts.get(workspaceId) && drafts.delete(workspaceId)) publish();
  });
  const projection: BrowserProjection = {
    async sync(_revision, _reset, changed) {
      if (!changed || changed === active()) await refresh();
    },
  };
  ctx.miniProjections.register('context-management', projection);
  void refresh();

  const write = async (values: ContextSettings | null) => {
    const id = active();
    if (!id) {
      const key = workspace();
      if (!key) throw new Error('Choose a workspace first.');
      if (values) drafts.set(key, values);
      else drafts.delete(key);
      publish();
      return;
    }
    const visit = selection.signal;
    try {
      await browserRequest(ctx, path(id), { ...payload('PUT', values), signal: visit });
    } catch (error) {
      if (!visit.aborted && !signal.aborted) throw error;
    }
    if (!visit.aborted && !signal.aborted) await refresh();
  };

  ctx.miniSlots.register(
    'conversation.composer-footer',
    function ConversationStatistics({ signal }) {
      const state = useSyncExternalStore(subscribe, readState);
      const id = useSyncExternalStore(subscribeSelection, active);
      if (!id) return null;
      const turns = state?.turns ?? 0;
      const steps = state?.steps ?? 0;
      const { modelMs, toolMs, ttftMs, tokensPerSecond, occupancy, usage: totals } = state ?? {};
      const ratio = occupancy ? occupancy.total / occupancy.window : undefined;
      const run =
        turns +
        (turns === 1 ? ' turn' : ' turns') +
        ' · ' +
        steps +
        (steps === 1 ? ' model step' : ' model steps');
      const runInfo = (
        <>
          {run}
          <span className="context-speed">
            {tokensPerSecond ? ' · ' + number.format(tokensPerSecond) + ' tok/s' : ''}
          </span>
        </>
      );
      const usage = totals
        ? short.format(totalInput(totals) + totals.output) + ' tok · Cache ' + cache(totals)
        : '— tok';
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
          <span>
            {ratio === undefined ? '—' : 'Last ' + (occupancy?.estimated ? '~' : '') + percent(ratio)}
          </span>
        </>
      );
      return (
        <div
          className="context-status"
          aria-label="Conversation statistics"
          style={{ visibility: state ? undefined : 'hidden' }}
        >
          <Statistic label="Run statistics" caption={runInfo} signal={signal}>
            <DefinitionList
              rows={[
                ['Turns', String(turns)],
                ['Model steps', String(steps)],
                ['Model time', modelMs === undefined ? undefined : seconds(modelMs)],
                ['Tool time', toolMs === undefined ? undefined : seconds(toolMs)],
                ['Average time to first token', ttftMs === undefined ? undefined : seconds(ttftMs)],
                [
                  'Output speed',
                  tokensPerSecond === undefined ? undefined : number.format(tokensPerSecond) + ' tok/s',
                ],
              ]}
            />
          </Statistic>
          <Statistic label="Token usage" caption={usage} signal={signal}>
            <DefinitionList rows={usageRows(totals)} />
          </Statistic>
          <Statistic
            label="Context usage"
            title="Last measured input / model window"
            caption={window}
            signal={signal}
          >
            <ContextOccupancy value={occupancy} />
          </Statistic>
        </div>
      );
    },
    { key: 'conversation-statistics' },
  );

  const compactConversation = async () => {
    const sessionId = active();
    if (!sessionId) throw new Error('Open a conversation to compact it.');
    const visit = selection.signal;
    const { compacted } = await browserRequest<{ compacted: boolean }>(
      ctx,
      '/sessions/' + encodeURIComponent(sessionId) + '/compact',
      { method: 'POST' },
    );
    if (!compacted && !visit.aborted) ctx.emit('conversation/feedback', 'Nothing to compact.');
  };

  ctx.miniSlots.register(
    'conversation.composer',
    function ContextSettingsButton({ signal }) {
      const state = useSyncExternalStore(subscribe, readState);
      const draft = useSyncExternalStore(subscribe, readDraft);
      const visit = useSyncExternalStore(subscribeSelection, () => selection.signal);
      const status = useSyncExternalStore(subscribeRun, () => runs.get().status);
      const submitting = useSyncExternalStore(subscribeComposer, () =>
        Boolean(ctx.get('miniComposer')?.draft().awaitingAcceptance),
      );
      const { trigger, panel, isOpen, hide, show } = usePopover(signal, settingsPlacement);
      const [open, setOpen] = useState(false);
      const id = active();
      useLayoutEffect(hide, [visit]);
      const disabled = Boolean(id && !state) || status === 'loading' || submitting;
      return (
        <div>
          <IconButton
            ref={trigger}
            name="settings"
            label="Context settings"
            disabled={disabled}
            onClick={() => (isOpen() ? hide() : show())}
          />
          <div
            ref={panel}
            className="ui-popover context-details"
            popover="auto"
            role="dialog"
            aria-label="Context settings"
            onToggle={({ currentTarget }) => setOpen(currentTarget.matches(':popover-open'))}
          >
            {open && (
              <ContextSettingsForm
                models={ctx.miniModels}
                initial={currentSettings()}
                signal={signal}
                write={write}
                canRestore={Boolean(id ? state?.customized : draft)}
                restore={async () => {
                  await write(null);
                  return currentSettings();
                }}
              />
            )}
          </div>
        </div>
      );
    },
    { key: 'context-settings', order: 10 },
  );

  ctx.inject(['miniMessages'], (history) => {
    history.miniMessages.registerFooterItem({
      id: 'token-usage',
      order: 0,
      visible: ({ target }) => target.type === 'assistant-turn',
      View({ sessionId, target, signal }) {
        const total = useSyncExternalStore(subscribe, () =>
          target.type === 'assistant-turn' && sessionId === active()
            ? state?.assistantUsage[target.id]
            : undefined,
        );
        return (
          total && (
            <Statistic
              className="turn-usage"
              label="Turn token usage"
              signal={signal}
              caption={short.format(totalInput(total) + total.output) + ' tok'}
            >
              <DefinitionList rows={usageRows(total)} />
            </Statistic>
          )
        );
      },
    });
  });
  ctx.inject(['miniComposer'], (composer) => {
    const compact: ComposerCommand = {
      name: 'compact',
      group: 'Conversation',
      description: 'Summarize earlier messages to free context',
      run: compactConversation,
    };
    composer.miniComposer.command(compact);
  });
}

function setup(ctx: Context) {
  ctx.on('internal/update', () => {});
  ctx.inject(['miniMessages'], (history) => {
    history.miniMessages.registerRecord('context-management', 'checkpoint', function Checkpoint({ record }) {
      const body = useRef<HTMLDivElement>(null);
      const content = record.content;
      if (typeof content !== 'string') throw new Error('Invalid checkpoint summary');
      useLayoutEffect(() => {
        renderMarkdown(body.current!, content);
      }, [content]);
      return (
        <details className="ui-record ui-disclosure">
          <summary>
            <Icon name="chevron" />
            <span className="ui-record-label">{record.title}</span>
          </summary>
          <div className="ui-record-body" ref={body} />
        </details>
      );
    });
  });
  ctx.inject(['miniRunProjection', 'miniModels', 'miniSlots', 'miniProjections', 'miniSelection'], (stats) =>
    mountStats(stats, () => profileSettings(ctx)),
  );
  ctx.inject(['miniSettingsRegistry', 'miniModels'], (settings) => {
    const configuration = browserPluginSettings(settings);
    const read = () => profileSettings(ctx);
    settings.miniSettingsRegistry.registerSection({
      id: 'context',
      title: 'Context',
      icon: 'file-text',
      order: 40,
    });
    const contribution: SettingsContribution = {
      id: 'context-management',
      sectionId: 'context',
      order: 10,
      View({ signal }) {
        return (
          <ContextSettingsForm
            models={settings.miniModels}
            initial={read()}
            signal={signal}
            write={(value) => configuration.patch({ ...value })}
            restore={async () => {
              await configuration.patch({ ...defaultContextSettings });
              return read();
            }}
          />
        );
      },
    };
    settings.miniSettingsRegistry.register(browserPluginId(ctx), contribution, configuration);
  });
}

export default { inject: [], apply: setup };
