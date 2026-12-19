import { createElement, Fragment, memo, useMemo, useRef, type ComponentProps, type ReactNode } from 'react';
import { Marked, type Token, type Tokens } from 'marked';
import katex from 'katex';
import { CodeBlock, type CodeLabels } from './code.tsx';
import { FileTypeIcon } from './file-type-icon.tsx';
import 'katex/dist/katex.min.css';
import css from './markdown-text.module.css';

export interface MarkdownLabels extends CodeLabels {
  table: string;
}
export function useMarkdownLabels(t: (key: keyof CodeLabels | 'markdownTable') => string): MarkdownLabels {
  return useMemo(
    () => ({
      code: t('code'),
      copy: t('copy'),
      copied: t('copied'),
      copyUnavailable: t('copyUnavailable'),
      table: t('markdownTable'),
    }),
    [t],
  );
}
export type MarkdownLinkPath = (href: string) => string | undefined;

const blockMath =
  /^ {0,3}(?:\$\$(?!\$)((?:\\[^\n]|[^\\$\n]|\$(?!\$)|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\$\$|\\\[((?:\\(?!\])[^\n]|[^\\\n]|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\\\])[ \t]*(?:\n|$)/;
const inlineMath =
  /^(?:\$(?![\s$])((?:\\[^\n]|[^\\$`\n])+)(?<!\s)\$(?![\d$])|\\\(((?:\\(?!\))[^\n]|[^\\`\n])+)\\\))/;
const gfm = new Marked({ gfm: true });
const math = new Marked({
  gfm: true,
  extensions: [
    {
      name: 'blockMath',
      level: 'block',
      start(src) {
        for (const opener of src.matchAll(/\n(?= {0,3}(?:\$\$|\\\[))/g)) {
          const index = opener.index + 1;
          if (blockMath.test(src.slice(index))) return index;
        }
      },
      tokenizer(src) {
        const match = blockMath.exec(src);
        const text = match?.[1] ?? match?.[2];
        if (match && text !== undefined) return { type: 'blockMath', raw: match[0], text: text.trim() };
      },
    },
    {
      name: 'inlineMath',
      level: 'inline',
      start: (src) => src.search(/\$|\\\(/),
      tokenizer(src) {
        if (this.lexer.state.inRawBlock) return;
        const match = inlineMath.exec(src);
        if (match) return { type: 'inlineMath', raw: match[0], text: match[1] ?? match[2] };
        const dollars = /^\$+/.exec(src);
        if (dollars) return { type: 'text', raw: dollars[0], text: dollars[0] };
      },
    },
  ],
});

/** KaTeX's generated tree becomes React nodes so its styles use CSSOM under the Host CSP. */
function formulaNode(node: ChildNode, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const element = node as Element;
  const props: Record<string, unknown> = { key };
  for (const { name, value } of element.attributes) {
    if (name === 'data-katex-style') {
      const style: Record<string, string> = {};
      for (const declaration of value.split(';')) {
        const colon = declaration.indexOf(':');
        if (colon === -1) continue;
        const property = declaration
          .slice(0, colon)
          .trim()
          .replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
        style[property] = declaration.slice(colon + 1).trim();
      }
      props.style = style;
    } else props[name === 'class' ? 'className' : name] = value;
  }
  return createElement(element.localName, props, ...[...element.childNodes].map(formulaNode));
}

const Formula = memo(function Formula({ text, displayMode }: { text: string; displayMode: boolean }) {
  let html: string;
  try {
    html = katex.renderToString(text, {
      displayMode,
      trust: false,
      throwOnError: false,
      maxSize: 20,
      maxExpand: 200,
    });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return <code>{text}</code>;
  }
  // Parsing a style attribute itself reports a CSP violation, even in a detached document.
  const parsed = new DOMParser().parseFromString(
    html.replaceAll(' style="', ' data-katex-style="'),
    'text/html',
  );
  return createElement(
    displayMode ? 'div' : 'span',
    {
      className: displayMode ? css.math : undefined,
      'data-math': displayMode ? 'block' : 'inline',
    },
    ...[...parsed.body.childNodes].map(formulaNode),
  );
});

function safeHref(href: string) {
  href = textValue(href);
  const value = href.replace(/[\u0000-\u0020]/g, '');
  if (/^(?:javascript|vbscript|data):/i.test(value)) return undefined;
  if (/^[a-z][\w+.-]*:/i.test(value) && !/^(?:https?|mailto|tel):/i.test(value)) return undefined;
  return href;
}

function textValue(text: string) {
  if (!text.includes('&')) return text;
  const decoder = document.createElement('textarea');
  decoder.innerHTML = text;
  return decoder.value;
}

function renderTokens(tokens: Token[], labels: MarkdownLabels, linkPath?: MarkdownLinkPath): ReactNode[] {
  return tokens.map((token, index) => (
    <Fragment key={index}>{renderToken(token, labels, linkPath)}</Fragment>
  ));
}

function renderBlocks(tokens: Token[], labels: MarkdownLabels, linkPath?: MarkdownLinkPath) {
  let offset = 0;
  return tokens.map((token) => {
    const key = offset;
    offset += token.raw.length;
    return <Fragment key={key}>{renderToken(token, labels, linkPath)}</Fragment>;
  });
}

function renderToken(token: Token, labels: MarkdownLabels, linkPath?: MarkdownLinkPath): ReactNode {
  switch (token.type) {
    case 'space':
    case 'def':
      return null;
    case 'heading':
      return createElement('h' + token.depth, null, renderTokens(token.tokens!, labels, linkPath));
    case 'paragraph':
      return <p>{renderTokens(token.tokens!, labels, linkPath)}</p>;
    case 'text':
      return token.tokens ? renderTokens(token.tokens!, labels, linkPath) : textValue(token.text);
    case 'escape':
      return token.text;
    case 'strong':
      return <strong>{renderTokens(token.tokens!, labels, linkPath)}</strong>;
    case 'em':
      return <em>{renderTokens(token.tokens!, labels, linkPath)}</em>;
    case 'del':
      return <del>{renderTokens(token.tokens!, labels, linkPath)}</del>;
    case 'codespan':
      return <code>{textValue(token.text)}</code>;
    case 'br':
      return <br />;
    case 'hr':
      return <hr />;
    case 'blockquote':
      return <blockquote>{renderTokens(token.tokens!, labels, linkPath)}</blockquote>;
    case 'html':
      return token.text;
    case 'image':
      return null;
    case 'link': {
      const href = safeHref(token.href);
      const children = renderTokens(token.tokens!, labels, linkPath);
      if (!href) return children;
      const path = linkPath?.(href);
      return (
        <a
          href={href}
          title={token.title || undefined}
          target="_blank"
          rel="noopener noreferrer"
          className={path ? css.fileLink : undefined}
        >
          {path && <FileTypeIcon path={path} className={css.fileIcon!} size={14} />}
          {children}
        </a>
      );
    }
    case 'code':
      return (
        <CodeBlock
          code={token.text}
          {...(token.lang ? { lang: token.lang.split(/\s/)[0] } : {})}
          labels={labels}
        />
      );
    case 'list': {
      const items = token.items.map((item: Tokens.ListItem, index: number) => (
        <li key={index}>
          {item.task && <input type="checkbox" disabled checked={item.checked} readOnly />}
          {renderTokens(item.tokens, labels, linkPath)}
        </li>
      ));
      if (token.ordered) return <ol start={token.start || undefined}>{items}</ol>;
      return <ul>{items}</ul>;
    }
    case 'table':
      return (
        <div className={css.table} role="region" tabIndex={0} aria-label={labels.table}>
          <table>
            <thead>
              <tr>
                {token.header.map((cell: { tokens: Token[] }, index: number) => (
                  <th key={index}>{renderTokens(cell.tokens, labels, linkPath)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {token.rows.map((row: { tokens: Token[] }[], index: number) => (
                <tr key={index}>
                  {row.map((cell, column) => (
                    <td key={column}>{renderTokens(cell.tokens, labels, linkPath)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'inlineMath':
      return <Formula text={token.text} displayMode={false} />;
    case 'blockMath':
      return <Formula text={token.text} displayMode />;
    default:
      return null;
  }
}

/** The committed occurrence retains parsed blocks before the two-block stream frontier. */
class StreamingRenderer {
  private source = '';
  private tail = '';
  private offset = 0;
  private trailingCR = false;
  private frozen: ReactNode[] = [];
  constructor(
    private readonly labels: MarkdownLabels,
    private readonly linkPath: MarkdownLinkPath | undefined,
  ) {}
  render(text: string) {
    if (!text.startsWith(this.source)) {
      this.source = this.tail = '';
      this.offset = 0;
      this.trailingCR = false;
      this.frozen = [];
    }
    const added = text.slice(this.source.length);
    this.source = text;
    const start = this.trailingCR && added.startsWith('\n') ? 1 : 0;
    this.trailingCR = added.endsWith('\r');
    this.tail += added.slice(start).replace(/\r\n?/g, '\n');
    const tokens = gfm.lexer(this.tail, { ...gfm.defaults });
    let keepFrom = tokens.length;
    for (let remaining = 2, token; remaining > 0 && (token = tokens[keepFrom - 1]); ) {
      keepFrom--;
      if (token.type !== 'space' && token.type !== 'def') remaining--;
    }
    const elements: ReactNode[] = [];
    let cursor = 0,
      frozenEnd = 0,
      frozenCount = 0;
    let matched = true;
    for (const [index, token] of tokens.entries()) {
      elements.push(
        <Fragment key={this.offset + cursor}>{renderToken(token, this.labels, this.linkPath)}</Fragment>,
      );
      matched &&= this.tail.startsWith(token.raw, cursor);
      cursor += token.raw.length;
      if (matched && index < keepFrom && cursor > 0 && this.tail[cursor - 1] === '\n') {
        frozenEnd = cursor;
        frozenCount = elements.length;
      }
    }
    this.frozen = [...this.frozen, ...elements.slice(0, frozenCount)];
    this.tail = this.tail.slice(frozenEnd);
    this.offset += frozenEnd;
    return [...this.frozen, ...elements.slice(frozenCount)];
  }
}

export const MarkdownText = memo(function MarkdownText({
  text,
  streaming = false,
  labels,
  linkPath,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'children'> & {
  text: string;
  streaming?: boolean;
  labels: MarkdownLabels;
  linkPath?: MarkdownLinkPath;
}) {
  const stream = useRef<{
    renderer: StreamingRenderer;
    labels: MarkdownLabels;
    linkPath: MarkdownLinkPath | undefined;
  }>(undefined);
  const children = useMemo(() => {
    if (!streaming) {
      stream.current = undefined;
      return renderBlocks(math.lexer(text), labels, linkPath);
    }
    if (!stream.current || stream.current.labels !== labels || stream.current.linkPath !== linkPath)
      stream.current = { renderer: new StreamingRenderer(labels, linkPath), labels, linkPath };
    return stream.current.renderer.render(text);
  }, [text, streaming, labels, linkPath]);
  return (
    <div {...props} data-markdown className={[css.markdown, className].filter(Boolean).join(' ')}>
      {children}
    </div>
  );
});
