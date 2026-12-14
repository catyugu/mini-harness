import './panel.css';
import { useState } from 'react';
import type { Context } from '@catyugu/mini-harness/cordis';
import { Button, Modal } from '@catyugu/mini-harness/ui-primitives';
import type { PagesPort } from '@catyugu/mini-harness/ui-layout';
import type {} from '@catyugu/mini-harness/settings/client';
import type { LocaleService } from '@catyugu/mini-harness/client-locale';
import type { ComposerModel } from '@catyugu/mini-harness/conversation/client';
import type { SlotPort } from '@catyugu/mini-harness/ui-slots';
import { browserPluginId } from '@catyugu/mini-harness/ui-runtime';
import { remoteCall } from '@catyugu/mini-harness/transport/client';
import { statusEndpoint } from './web/shared.ts';

declare module '@catyugu/mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-panel':
      | 'title'
      | 'previewTitle'
      | 'ready'
      | 'preview'
      | 'dialog'
      | 'enabled'
      | 'optional'
      | 'useMessage'
      | 'message'
      | 'attachments'
      | 'remove'
      | 'send';
  }
}
export const inject = ['miniPages', 'miniComposer', 'miniSlots', 'locale'];
export async function apply(ctx: Context) {
  const locale: LocaleService = ctx.locale;
  locale.register('example-panel', {
    en: {
      title: 'Example panel',
      previewTitle: 'Example preview',
      ready: 'Example panel is ready.',
      preview: 'Preview',
      dialog: 'This dialog belongs to the example panel.',
      enabled: 'The host has enabled the replacement composer.',
      optional: 'The example panel can also replace the conversation composer.',
      useMessage: 'Use message in draft',
      message: 'Replacement message',
      attachments: 'Replacement attachments',
      remove: 'Remove {name}',
      send: 'Send replacement message',
    },
    zh: {
      title: '示例面板',
      previewTitle: '示例预览',
      ready: '示例面板已就绪。',
      preview: '预览',
      dialog: '此对话框由示例面板提供。',
      enabled: 'Host 已启用替代输入框。',
      optional: '示例面板也可以替换会话输入框。',
      useMessage: '将消息放入草稿',
      message: '替代消息输入框',
      attachments: '替代输入框附件',
      remove: '移除 {name}',
      send: '发送替代消息',
    },
  });
  const id = browserPluginId(ctx);
  const status = await remoteCall(ctx, statusEndpoint(id), {});
  if (status.replaceComposer) {
    const { replaceComposer } = await import('./web/composer.tsx');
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
  slots.inject('settings.section', () =>
    slots.register(
      {
        name: 'settings.section',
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
  slots.inject('conversation.message-footer', () =>
    slots.register(
      {
        name: 'conversation.message-footer',
        id: id + ':use-message',
        locale: 'example-panel',
        inject: () => ({ insert: (text: string) => composer.insert(text) }),
      },
      function Footer({ target, insert, t }) {
        return target.type === 'assistant-turn' && target.rawText ? (
          <Button title={t('useMessage')} onClick={() => insert(target.rawText)}>
            {t('useMessage')}
          </Button>
        ) : null;
      },
    ),
  );
}
