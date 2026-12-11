import './style.css';
import './api.ts';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { DisclosureRow } from '@mini-harness/ui-components';
import { en, zh } from './locale.ts';
import { registerContextMenu } from './context-menu.tsx';
import { registerConnections } from './connections.tsx';
import { registerSessionPanel } from './session-panel.tsx';
import { registerDeliverables } from './deliverables.tsx';
import { registerReview } from './review.tsx';
import { registerChats } from './chat.tsx';

function apply(ctx: Context) {
  ctx.locale.register('extension-hosts', { en, zh });
  registerContextMenu(ctx);
  registerConnections(ctx);
  registerSessionPanel(ctx);
  registerDeliverables(ctx);
  registerReview(ctx);
  registerChats(ctx);
  ctx.miniSlots.registerFactory(
    'tool.cordis.run',
    ctx.miniSlots.bind(
      (_owner: Observable<FactoryViewProps<'tool.cordis.run'>>) => ({}),
      function CordisRun({ pluginId, packageId, pluginRunId, title, status, text }) {
        return (
          <DisclosureRow
            className="ui-record"
            title={
              <>
                {text(title)}
                <span className="hint">{text(status)}</span>
              </>
            }
            open
          >
            <Slot name="tool.view.cordis" entryKey={pluginId} owner={{ pluginId, packageId, pluginRunId }} />
          </DisclosureRow>
        );
      },
      'extension-hosts',
    ),
    { scope: 'session', slots: {}, children: { 'tool.view.cordis': { kind: 'keyed', scope: 'session' } } },
  );
}

export default { inject: ['miniSlots', 'locale'], apply };
