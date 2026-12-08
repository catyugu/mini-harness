import { Fragment, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ComposerCommand } from '@mini-harness/conversation/browser/composer-api';
import type { RunProjection } from '@mini-harness/conversation/browser/run-projection-api';
import type { SettingsContribution } from '@mini-harness/settings/browser/api';
import type { SlotRenderer } from '@mini-harness/ui-slots/browser/api';
import type { BrowserProjection } from '@mini-harness/ui-runtime/projection-api';
import { bindPopover, iconButton, Icon } from '@mini-harness/ui-components';
import { renderMarkdown } from '@mini-harness/ui-markdown';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import {
  defaultContextSettings,
  type ContextSettings,
  type ContextState,
  type TokenTotals,
} from '../shared/state.ts';
import { settingsForm } from './form.ts';

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const short = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const percent = (value: number) => number.format(value * 100) + '%';
const tokens = (count: number) => number.format(count) + ' tok';
const seconds = (ms: number) => number.format(ms / 1000) + ' s';
const totalInput = ({ input, cacheRead, cacheWrite = 0 }: TokenTotals) => input + cacheRead + cacheWrite;
const cache = (usage: TokenTotals) =>
  totalInput(usage) ? percent(usage.cacheRead / totalInput(usage)) : '—';

function button(label: string) {
  const result = document.createElement('button');
  result.type = 'button';
  result.textContent = label;
  return result;
}

function detail(label: string, signal: AbortSignal) {
  const node = document.createElement('div');
  const trigger = button(label);
  trigger.className = 'context-statistic link-button';
  trigger.setAttribute('aria-label', label);
  trigger.title = label;
  trigger.setAttribute('aria-haspopup', 'dialog');
  const panel = document.createElement('div');
  panel.className = 'ui-popover context-details';
  panel.setAttribute('popover', 'auto');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', label);
  node.append(trigger, panel);
  const show = bindPopover(trigger, panel, signal, { width: 340, prefer: 'above', maxHeight: 510 });
  trigger.onclick = () => {
    if (panel.matches(':popover-open')) panel.hidePopover();
    else {
      show();
    }
  };
  return { node, trigger, panel };
}

function rows(list: HTMLElement, values: [string, string | undefined][]) {
  list.replaceChildren(
    ...values.flatMap(([label, value]) => {
      if (value === undefined) return [];
      const key = document.createElement('dt');
      key.textContent = label;
      const description = document.createElement('dd');
      description.textContent = value;
      return [key, description];
    }),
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

function showUsage(list: HTMLElement, usage?: TokenTotals) {
  rows(list, usageRows(usage));
}

function showOccupancy(list: HTMLElement, bar: HTMLElement, state: ContextState) {
  const { occupancy: value } = state;
  const estimate = value?.estimated ? '~' : '';
  const show = (count: number) => estimate + tokens(count);
  rows(list, [
    ['Last measured input', value ? show(value.total) : 'Unavailable'],
    ['Model window', value ? tokens(value.window) : undefined],
    ['System prompt', value ? show(value.system) : undefined],
    ['Tool schemas', value ? show(value.tools) : undefined],
    ['Messages', value ? show(value.messages) : undefined],
    ['Input budget', value ? tokens(value.budget) : undefined],
    ['Input budget used', value ? estimate + percent(value.total / value.budget) : undefined],
  ]);
  bar.hidden = !value;
  bar.replaceChildren(
    ...(value
      ? [value.system, value.tools, value.messages].map((size, index) => {
          const segment = document.createElement('span');
          segment.className = 'context-segment-' + index;
          segment.style.flexBasis = percent(Math.min(size / value.window, 1));
          return segment;
        })
      : []),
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
  const active = () => selection.activeConversation;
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

  runs.subscribe(['status'], publish, signal);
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
    if (options.context === drafts.get(workspaceId)) drafts.delete(workspaceId);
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

  const statistics: SlotRenderer = (signal) => {
    const row = document.createElement('div');
    row.className = 'context-status';
    row.setAttribute('aria-label', 'Conversation statistics');
    const run = detail('Run statistics', signal);
    const usage = detail('Token usage', signal);
    const context = detail('Context usage', signal);
    context.trigger.title = 'Last measured input / model window';
    const speed = document.createElement('span');
    speed.className = 'context-speed';
    const runList = document.createElement('dl'),
      usageList = document.createElement('dl'),
      contextList = document.createElement('dl');
    const bar = document.createElement('div');
    bar.className = 'context-bar';
    bar.setAttribute('aria-hidden', 'true');
    const ring = document.createElement('span');
    ring.className = 'context-ring';
    ring.setAttribute('aria-hidden', 'true');
    const windowRatio = document.createElement('span');
    context.trigger.replaceChildren(ring, windowRatio);
    run.panel.append(runList);
    usage.panel.append(usageList);
    context.panel.append(bar, contextList);
    row.append(run.node, usage.node, context.node);

    function render() {
      row.hidden = !active();
      row.style.visibility = state ? '' : 'hidden';
      if (!state) {
        for (const item of [run, usage, context])
          if (item.panel.matches(':popover-open')) item.panel.hidePopover();
        return;
      }
      const { turns, steps, tokensPerSecond, modelMs, toolMs, ttftMs, occupancy, usage: totals } = state;
      speed.textContent = tokensPerSecond ? ' · ' + number.format(tokensPerSecond) + ' tok/s' : '';
      run.trigger.replaceChildren(
        turns +
          (turns === 1 ? ' turn' : ' turns') +
          ' · ' +
          steps +
          (steps === 1 ? ' model step' : ' model steps'),
        speed,
      );
      rows(runList, [
        ['Turns', String(turns)],
        ['Model steps', String(steps)],
        ['Model time', modelMs === undefined ? undefined : seconds(modelMs)],
        ['Tool time', toolMs === undefined ? undefined : seconds(toolMs)],
        ['Average time to first token', ttftMs === undefined ? undefined : seconds(ttftMs)],
        [
          'Output speed',
          tokensPerSecond === undefined ? undefined : number.format(tokensPerSecond) + ' tok/s',
        ],
      ]);
      usage.trigger.textContent = totals
        ? short.format(totalInput(totals) + totals.output) + ' tok · Cache ' + cache(totals)
        : '— tok';
      showUsage(usageList, totals);
      const ratio = occupancy ? occupancy.total / occupancy.window : undefined;
      ring.style.setProperty('--context-fill', ratio === undefined ? '0%' : percent(Math.min(1, ratio)));
      windowRatio.textContent =
        ratio === undefined ? '—' : 'Last ' + (occupancy?.estimated ? '~' : '') + percent(ratio);
      showOccupancy(contextList, bar, state);
    }
    updates.addEventListener('change', render, { signal });
    render();
    return row;
  };
  ctx.miniSlots.register('conversation.composer-footer', statistics);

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
    (signal) => {
      const node = document.createElement('div');
      const trigger = iconButton('Context settings', 'settings');
      const panel = document.createElement('div');
      panel.className = 'ui-popover context-details';
      panel.setAttribute('popover', 'auto');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', 'Context settings');
      node.append(trigger, panel);
      const show = bindPopover(trigger, panel, signal, { width: 300, prefer: 'above' });
      const draft = () => {
        const key = workspace();
        return key ? drafts.get(key) : undefined;
      };
      const currentSettings = () => state?.settings ?? draft() ?? defaults();
      trigger.onclick = () => {
        if (panel.matches(':popover-open')) panel.hidePopover();
        else {
          form.update(currentSettings());
          show();
        }
      };
      const form = settingsForm(ctx, signal, write, async () => {
        await write(null);
        return currentSettings();
      });
      panel.append(form.node);
      let shownId = active();
      let shownWorkspace = workspace();
      const render = () => {
        const id = active();
        const key = workspace();
        trigger.disabled =
          Boolean(id && !state) ||
          runs.get().status === 'loading' ||
          Boolean(ctx.get('miniComposer')?.draft().awaitingAcceptance);
        if (shownId !== id || shownWorkspace !== key) {
          shownId = id;
          shownWorkspace = key;
          if (panel.matches(':popover-open')) panel.hidePopover();
        }
        form.reset.disabled = !(id ? state?.customized : draft());
      };
      updates.addEventListener('change', render, { signal });
      render();
      return node;
    },
    { order: 10 },
  );

  ctx.inject(['miniMessages'], (history) => {
    const subscribe = (listener: () => void) => {
      updates.addEventListener('change', listener);
      return () => updates.removeEventListener('change', listener);
    };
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
        const trigger = useRef<HTMLButtonElement>(null);
        const panel = useRef<HTMLDivElement>(null);
        const toggle = useRef<() => void>(null);
        const available = Boolean(total);
        useLayoutEffect(() => {
          if (!available) return;
          const lifetime = new AbortController();
          const node = panel.current!;
          const show = bindPopover(trigger.current!, node, AbortSignal.any([signal, lifetime.signal]), {
            width: 340,
            prefer: 'above',
            maxHeight: 510,
          });
          toggle.current = () => {
            if (node.matches(':popover-open')) node.hidePopover();
            else show();
          };
          return () => {
            lifetime.abort();
            toggle.current = null;
          };
        }, [available, signal]);
        if (!total) return null;
        return (
          <div className="turn-usage">
            <button
              type="button"
              ref={trigger}
              className="context-statistic link-button"
              aria-label="Turn token usage"
              title="Turn token usage"
              aria-haspopup="dialog"
              onClick={() => {
                if (!signal.aborted) toggle.current?.();
              }}
            >
              {short.format(totalInput(total) + total.output)} tok
            </button>
            <div
              ref={panel}
              className="ui-popover context-details"
              popover="auto"
              role="dialog"
              aria-label="Turn token usage"
            >
              <dl>
                {usageRows(total).map(
                  ([label, value]) =>
                    value !== undefined && (
                      <Fragment key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </Fragment>
                    ),
                )}
              </dl>
            </div>
          </div>
        );
      },
    });
  });
  ctx.inject(['miniComposer'], (composer) => {
    composer.on('composer/changed', publish);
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
      render({ signal }) {
        const form = settingsForm(
          settings,
          signal,
          (value) => configuration.patch({ ...value }),
          async () => {
            await configuration.patch({ ...defaultContextSettings });
            return read();
          },
        );
        const update = () => form.update(read());
        configuration.onUpdate(update, signal);
        update();
        return form.node;
      },
    };
    settings.miniSettingsRegistry.register(browserPluginId(ctx), contribution, configuration);
  });
}

export default { inject: [], apply: setup };
