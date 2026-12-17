import type { MessageFooterTarget } from '@catyugu/mini-harness/conversation-view/client';
import './panel.css';
import { useState } from 'react';
import type { Context } from '@catyugu/mini-harness/cordis';
import { Button, Modal } from '@catyugu/mini-harness/ui-primitives';
import type { PagesPort } from '@catyugu/mini-harness/ui-layout';
import { settingsSection } from '@catyugu/mini-harness/settings/client';
import type { LocaleService } from '@catyugu/mini-harness/client-locale';
import type { ComposerModel } from '@catyugu/mini-harness/conversation-composer/client';
import type { SlotPort } from '@catyugu/mini-harness/ui-slots';
import { browserPluginId } from '@catyugu/mini-harness/plugin-configuration/client';
import { remoteCall } from '@catyugu/mini-harness/transport/client';
import { statusEndpoint } from './shared.ts';
import { en, zh } from './panel-locale.ts';

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-panel': keyof typeof en;
  }
}
export const inject = ['miniPages', 'miniComposer', 'miniSlots', 'locale'];
export async function apply(ctx: Context) {
  const locale: LocaleService = ctx.locale;
  locale.register('example-panel', { en, zh });
  const id = browserPluginId(ctx);
  const status = await remoteCall(ctx, statusEndpoint(id), {});
  if (status.replaceComposer) {
    const { replaceComposer } = await import('./composer.tsx');
    replaceComposer(ctx);
  }
  const page = id + ':example';
  const pages: PagesPort = ctx.miniPages;
  const composer: ComposerModel = ctx.miniComposer;
  const slots: SlotPort = ctx.miniSlots;
  slots.inject('sidebar.actions', () =>
    slots.register(
      {
        name: 'sidebar.actions',
        id: page,
        locale: 'example-panel',
        inject: () => ({ open: () => pages.open(page) }),
      },
      function Launcher({ open, t }) {
        return <Button onClick={open}>{t('title')}</Button>;
      },
    ),
  );
  slots.inject('main', () =>
    slots.register({ name: 'main', key: page, locale: 'example-panel' }, function Panel({ t }) {
      const [open, setOpen] = useState(false);
      return (
        <section className="example-panel">
          <p role="status">{t('ready')}</p>
          <Button variant="primary" onClick={() => setOpen(true)}>
            {t('preview')}
          </Button>
          {open && (
            <Modal open title={t('previewTitle')} closeLabel={t('close')} onClose={() => setOpen(false)}>
              <p role="status">{t('dialog')}</p>
            </Modal>
          )}
        </section>
      );
    }),
  );
  slots.inject(settingsSection, () =>
    slots.register(
      {
        name: settingsSection,
        id: 'browser-panel',
        label: { en: 'Browser panel', zh: '浏览器面板' },
        inject: () => ({ enabled: status.replaceComposer }),
        locale: 'example-panel',
      },
      function Settings({ enabled, t }) {
        return <p role="status">{t(enabled ? 'enabled' : 'optional')}</p>;
      },
    ),
  );
  const reusableText = (target: MessageFooterTarget) =>
    target.type === 'assistant-turn' ? target.rawText : '';
  slots.inject('conversation.message-footer', () =>
    slots.register(
      {
        name: 'conversation.message-footer',
        id: id + ':use-message',
        locale: 'example-panel',
        inject: () => ({ insert: (text: string) => composer.insert(text) }),
      },
      function Footer({ target, insert, t }) {
        const text = reusableText(target);
        return text ? (
          <Button title={t('useMessage')} onClick={() => insert(text)}>
            {t('useMessage')}
          </Button>
        ) : null;
      },
    ),
  );
}
