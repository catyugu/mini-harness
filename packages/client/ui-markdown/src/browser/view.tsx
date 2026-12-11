import { createElement, Fragment, memo, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { ActionButton, Icon } from '@mini-harness/ui-components';
import type { MarkdownProps } from './api.ts';
import { createMarkdownBlocks, type MarkdownNode } from './markdown.ts';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';

export const en = {
  table: 'Markdown table',
  code: 'Code',
  copy: 'Copy',
  copied: 'Copied',
  copyUnavailable: 'Copy unavailable',
};
export const zh: Record<keyof typeof en, string> = {
  table: 'Markdown 表格',
  code: '代码',
  copy: '复制',
  copied: '已复制',
  copyUnavailable: '无法复制',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    markdown: keyof typeof en;
  }
}
type Presentation = Pick<MarkdownProps, 'Fence' | 'linkIcon' | 'labels'> & {
  t: TranslateNS<'markdown'>;
  viewSignal: AbortSignal;
};
const Block = memo(function Block({
  nodes,
  t,
  viewSignal,
  Fence,
  linkIcon,
  labels,
}: Presentation & { nodes: readonly MarkdownNode[]; localeRevision: number | undefined }) {
  const label = (key: keyof typeof en) => labels?.[key] ?? t(key);
  function render(node: MarkdownNode, key: number): ReactNode {
    if (typeof node === 'string') return node;
    if (node.kind === 'math')
      return createElement(node.display ? 'div' : 'span', {
        key,
        className: node.display ? 'markdown-math' : undefined,
        dangerouslySetInnerHTML: { __html: node.html },
      });
    if (node.kind === 'fence') {
      const body = (
        <div className="code-block">
          <div className="code-header">
            <span>{node.language || label('code')}</span>
            <ActionButton
              label={label('copy')}
              successLabel={label('copied')}
              failureLabel={() => label('copyUnavailable')}
              icon="copy"
              signal={viewSignal}
              run={() => navigator.clipboard.writeText(node.code)}
            />
          </div>
          <pre>
            <code className={node.language ? 'language-' + node.language : undefined}>{node.code}</code>
          </pre>
        </div>
      );
      return Fence ? (
        <Fence key={key} language={node.language} code={node.code}>
          {body}
        </Fence>
      ) : (
        <Fragment key={key}>{body}</Fragment>
      );
    }
    let children = node.children.map(render);
    let attributes = node.attributes;
    if (node.tag === 'a' && typeof attributes.href === 'string') {
      const spec = linkIcon?.(attributes.href);
      if (spec) {
        children = [<Icon key="icon" name={spec} />, ...children];
        attributes = { ...attributes, className: 'markdown-link-with-icon' };
      }
    }
    const element = createElement(node.tag, { ...attributes, key }, children.length ? children : undefined);
    return node.tag === 'table' ? (
      <div key={key} className="markdown-table" tabIndex={0} role="region" aria-label={label('table')}>
        {element}
      </div>
    ) : (
      element
    );
  }
  return <>{nodes.map(render)}</>;
});

export function MarkdownView({
  text,
  streaming,
  revision,
  className,
  localeRevision,
  ...presentation
}: MarkdownProps & Presentation & { localeRevision?: number }) {
  const parser = useMemo(createMarkdownBlocks, []);
  const [blocks, setBlocks] = useState(() => parser.update(text, streaming, revision));
  useLayoutEffect(() => {
    setBlocks(parser.update(text, streaming, revision));
  }, [parser, text, streaming, revision]);
  return (
    <div className={className ? className + ' markdown' : 'markdown'}>
      {blocks.map((block) => (
        <Block
          key={block.id}
          nodes={block.nodes}
          localeRevision={localeRevision}
          {...presentation}
          t={presentation.t}
        />
      ))}
    </div>
  );
}

export function bindMarkdown(slots: Context['miniSlots']) {
  const Bound = slots.bind(
    (_owner: Observable<{ markdown: MarkdownProps }>, viewSignal) => ({ viewSignal }),
    'markdown',
  )(function Markdown({ markdown, viewSignal, t, localeRevision }) {
    return (
      <MarkdownView
        {...markdown}
        t={t}
        viewSignal={viewSignal}
        {...(localeRevision === undefined ? {} : { localeRevision })}
      />
    );
  });
  return function Markdown(markdown: MarkdownProps) {
    return <Bound markdown={markdown} />;
  };
}
