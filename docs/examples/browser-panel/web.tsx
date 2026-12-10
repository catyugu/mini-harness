import type { Context } from 'mini-harness/cordis';
import { Button } from 'mini-harness/ui-components';
import type { DialogViewProps } from 'mini-harness/ui-layout';
import type {} from 'mini-harness/ui-settings';
import type {} from 'mini-harness/locale';
import type { MessageFooterContext } from 'mini-harness/conversation/history';
import type { SlotViewProps, PropsLocale } from 'mini-harness/ui-slots';
import { browserPluginId } from 'mini-harness/ui-runtime/config';
import { remoteCall } from 'mini-harness/ui-runtime/remote';
import { statusEndpoint } from './web/shared.ts';
import { replaceComposer } from './web/composer.tsx';

declare module 'mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'example-panel':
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
export const inject = ['miniDialogs', 'miniPages', 'miniSettings', 'miniComposer', 'miniSlots', 'locale'];
export async function apply(ctx: Context) {
  ctx.locale.register('example-panel', {
    en: {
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
  if (status.replaceComposer) replaceComposer(ctx);
  const modal = ctx.miniDialogs.create<void>(
    { en: 'Example preview', zh: '示例预览' },
    ctx.miniSlots.bind(
      (_owner: DialogViewProps<void>) => ({}),
      function Preview({ t }) {
        return <p role="status">{t('dialog')}</p>;
      },
      'example-panel',
    ),
  );
  ctx.miniPages.contribute(id + ':example', {
    title: { en: 'Example panel', zh: '示例面板' },
    View: ctx.miniSlots.bind(
      (_: SlotViewProps) => ({ preview: () => modal.open() }),
      function Panel({ t, preview }: SlotViewProps & PropsLocale<'example-panel'> & { preview(): void }) {
        return (
          <section>
            <p role="status">{t('ready')}</p>
            <Button variant="primary" onClick={preview}>
              {t('preview')}
            </Button>
          </section>
        );
      },
      'example-panel',
    ),
  });
  ctx.miniSettings.registerSection({ id: 'browser-panel', title: { en: 'Browser panel', zh: '浏览器面板' } });
  ctx.miniSlots.register(
    'settings.section.browser-panel',
    ctx.miniSlots.bind(
      (_: SlotViewProps) => ({ enabled: status.replaceComposer }),
      function Settings({ enabled, t }: SlotViewProps & PropsLocale<'example-panel'> & { enabled: boolean }) {
        return <p role="status">{t(enabled ? 'enabled' : 'optional')}</p>;
      },
      'example-panel',
    ),
    { key: id + ':info' },
  );
  ctx.miniSlots.register(
    'conversation.message-footer',
    ctx.miniSlots.bind(
      (owner: MessageFooterContext) => ({ insert: () => ctx.miniComposer.insert(owner.target.rawText) }),
      function Footer({
        target,
        insert,
        t,
      }: MessageFooterContext & PropsLocale<'example-panel'> & { insert(): void }) {
        return target.type === 'assistant-turn' && target.rawText ? (
          <Button title={t('useMessage')} onClick={insert}>
            {t('useMessage')}
          </Button>
        ) : null;
      },
      'example-panel',
    ),
    { key: id + ':use-message' },
  );
}
