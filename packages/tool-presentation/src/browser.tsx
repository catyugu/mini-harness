import { useState, type ReactNode } from 'react';
import { DisclosureRow, CodeBlock, ImagePreview } from '@mini-harness/ui-primitives';
import type { PropsLocale } from '@mini-harness/ui-slots';
import { imageMimeType } from '@mini-harness/image-format';
import css from './browser/style.module.css';
import type { ToolDisplay } from './shared.ts';
import type { RecordViewProps } from '@mini-harness/conversation-view/client';

export type ToolView = ToolDisplay & { streams?: Readonly<Record<string, string>> };

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'conversation.tool-view': { kind: 'keyed'; scope: 'resource'; props: Pick<RecordViewProps, 'record'> };
  }
}

export function toolView({ record }: Pick<RecordViewProps, 'record'>): ToolView {
  return {
    ...(record.content as ToolDisplay),
    ...(record.streams === undefined ? {} : { streams: record.streams }),
  };
}

export function ToolOutput({ tool, text }: { tool: ToolView } & Pick<PropsLocale<'common'>, 'text'>) {
  const output =
    tool.content?.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n') ||
    Object.values(tool.streams ?? {}).join('');
  return (
    <>
      {output && <CodeBlock code={output} highlight={false} />}
      {tool.content?.map(
        (block, index) =>
          block.type === 'image' &&
          imageMimeType.test(block.mimeType) &&
          block.data && (
            <ImagePreview
              key={index}
              alt={text({ en: 'Tool output', zh: '工具输出' })}
              src={'data:' + block.mimeType + ';base64,' + block.data}
              loadingLabel={text({ en: 'Loading image…', zh: '正在加载图片…' })}
              failedLabel={text({ en: 'Could not load image', zh: '无法加载图片' })}
            />
          ),
      )}
    </>
  );
}

const states = {
  finished: { en: 'Done', zh: '完成' },
  running: { en: 'Running', zh: '运行中' },
  pending: { en: 'Not delivered', zh: '未交付' },
  denied: { en: 'Denied', zh: '已拒绝' },
  skipped: { en: 'Skipped', zh: '已跳过' },
  cancelled: { en: 'Cancelled', zh: '已取消' },
  error: { en: 'Failed', zh: '失败' },
};

/** Ordinary fallback presentation; each keyed tool view owns its content and injections. */
export function ToolCard({
  record,
  text,
  preview,
  headerAccessory,
  status,
  input,
  children,
}: RecordViewProps &
  Pick<PropsLocale<'common'>, 'text'> & {
    preview?: ReactNode;
    headerAccessory?: ReactNode;
    status?: ReactNode;
    input?: ReactNode;
    children?: ReactNode;
  }) {
  const [open, setOpen] = useState(false);
  const tool = toolView({ record });
  const elapsed = tool.elapsedMs;
  return (
    <DisclosureRow
      className={css['tool-card']!}
      data-tool-call
      open={open}
      onToggle={() => setOpen(!open)}
      running={tool.state === 'running'}
      data-state={tool.state}
      title={tool.name.replaceAll('_', ' ')}
      collapsedContent={preview}
      headerAccessory={
        <>
          {headerAccessory}
          {elapsed !== undefined && Number.isFinite(elapsed) && (
            <span className={css['tool-duration']!}>
              {elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(1) + ' s'}
            </span>
          )}
          <span className={css['tool-state']!}>{status ?? text(states[tool.state])}</span>
        </>
      }
    >
      <div className={css['tool-content']!}>
        {input === undefined
          ? tool.arguments !== undefined && (
              <CodeBlock className={css['tool-arguments']!} code={JSON.stringify(tool.arguments, null, 2)} />
            )
          : input}
        {children === undefined ? <ToolOutput tool={tool} text={text} /> : children}
      </div>
    </DisclosureRow>
  );
}

import type { Context } from '@mini-harness/cordis';
import type { SlotComponentPropsOf } from '@mini-harness/ui-slots';
import { toolRecordOwner } from './shared.ts';

export default {
  inject: ['miniSlots', 'locale'],
  apply(ctx: Context) {
    ctx.miniSlots.inject('conversation.record', () =>
      ctx.miniSlots.register(
        {
          name: 'conversation.record',
          key: toolRecordOwner + ':*',
          locale: 'common',
          children: { 'conversation.tool-view': { kind: 'keyed', scope: 'resource' } },
        },
        function ToolRecord(
          props: SlotComponentPropsOf<'conversation.record', unknown, 'conversation.tool-view'> &
            PropsLocale<'common'>,
        ) {
          const { record, renderSlot } = props;
          return renderSlot(
            'conversation.tool-view',
            { record },
            {
              entryKey: record.kind,
              fallback: <ToolCard {...props} />,
            },
          );
        },
      ),
    );
  },
};
