import type { Context } from 'mini-harness/cordis';
import * as ui from 'mini-harness/ui-components';
import type { PageContribution } from 'mini-harness/ui-layout';
import type { SettingsContribution } from 'mini-harness/ui-settings';
import { actionControl } from 'mini-harness/conversation/history';

import { browserPluginId, browserPluginSettings } from 'mini-harness/ui-runtime/plugin-settings';
import { browserRequest } from 'mini-harness/ui-runtime/http';

import { replaceComposer } from './web/composer.tsx';

export const inject = [
  'miniDialogs',
  'miniPages',
  'miniSettingsRegistry',
  'miniMessages',
  'miniComposer',
  'miniSlots',
  'miniRunProjection',
];

export async function apply(ctx: Context, config: { replaceComposer: boolean }) {
  const { miniComposer } = ctx;
  const id = browserPluginId(ctx);
  const status = await browserRequest<{ replaceComposer: boolean }>(
    ctx,
    '/extensions/' + encodeURIComponent(id) + '/status',
  );
  if (config.replaceComposer) replaceComposer(ctx);
  const modal = ctx.miniDialogs.create<void>('Example preview', function Preview() {
    return <p role="status">This dialog belongs to the example panel.</p>;
  });
  ctx.miniPages.contribute(id + ':example', {
    title: 'Example panel',
    View({ signal }) {
      return (
        <section>
          <p role="status">Example panel is ready.</p>
          <ui.Button
            variant="primary"
            onClick={() => {
              if (!signal.aborted) modal.open();
            }}
          >
            Preview
          </ui.Button>
        </section>
      );
    },
  } satisfies PageContribution);
  ctx.miniSettingsRegistry.registerSection({ id: 'browser-panel', title: 'Browser panel' });
  ctx.miniSettingsRegistry.register(
    id,
    {
      id: 'example-info',
      sectionId: 'browser-panel',
      View() {
        return (
          <p role="status">
            {status.replaceComposer
              ? 'The host has enabled the replacement composer.'
              : 'The example panel can also replace the conversation composer.'}
          </p>
        );
      },
    } satisfies SettingsContribution,
    browserPluginSettings(ctx),
  );
  ctx.miniMessages.registerFooterItem(
    actionControl({
      id: 'example-use-message',
      label: 'Use message in draft',
      icon: 'copy',
      visible: ({ target }) => target.type === 'assistant-turn' && Boolean(target.rawText),
      run: ({ target }) => miniComposer.insert(target.rawText),
    }),
  );
}
