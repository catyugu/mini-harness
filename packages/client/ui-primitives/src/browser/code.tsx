import { memo, type ReactNode } from 'react';
import { Button } from './button-view.tsx';
import { useClipboardCopy } from './use-clipboard-copy.ts';
import css from './code.module.css';

export interface CodeLabels {
  code: string;
  copy: string;
  copied: string;
  copyUnavailable: string;
}

const tokens =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\/\/.*$|#.*$)|(\b(?:const|let|var|function|return|export|import|async|await|class|interface|def|fn|if|else|for|while|true|false|null|None|void|public|private)\b)|(\b\d+(?:\.\d+)?\b)/g;

const CodeLine = memo(function CodeLine({ text, highlight }: { text: string; highlight: boolean }) {
  if (!highlight || text.length > 2048) return text;
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    let kind = 'number';
    if (match[1]) kind = 'string';
    else if (match[2]) kind = 'comment';
    else if (match[3]) kind = 'keyword';
    parts.push(
      text.slice(offset, match.index),
      <span key={match.index} className={css[kind]}>
        {match[0]}
      </span>,
    );
    offset = match.index + match[0].length;
  }
  parts.push(text.slice(offset));
  return parts;
});

function CodeToolbar({ code, lang, labels }: { code: string; lang?: string; labels: CodeLabels }) {
  const { status, onCopy } = useClipboardCopy(code);
  let copyLabel = labels.copy;
  if (status === 'copied') copyLabel = labels.copied;
  else if (status === 'error') copyLabel = labels.copyUnavailable;
  return (
    <div className={css.header} data-code-block-banner>
      <span>{lang || labels.code}</span>
      <Button
        size="sm"
        variant="ghost"
        disabled={status === 'pending' || status === 'copied'}
        onClick={onCopy}
      >
        {copyLabel}
      </Button>
    </div>
  );
}

export function CodeBlock({
  code,
  lang,
  labels,
  limit,
  lineNumbers = false,
  highlight = true,
  className,
}: {
  code: string;
  lang?: string;
  labels?: CodeLabels;
  limit?: { lines: number; notice: string };
  lineNumbers?: boolean;
  highlight?: boolean;
  className?: string;
}) {
  const lines = code.split('\n', limit && limit.lines + 1);
  if (limit && lines.length > limit.lines) lines[limit.lines] = limit.notice;
  return (
    <div className={[css.block, className].filter(Boolean).join(' ')} data-code-block>
      {labels && <CodeToolbar code={code} {...(lang ? { lang } : {})} labels={labels} />}
      <pre>
        <code>
          {lines.map((text, index) => (
            <span key={index} className={css.line} data-line={lineNumbers ? index + 1 : undefined}>
              {lineNumbers && <span className={css.lineNumber} aria-hidden="true" data-number={index + 1} />}
              <CodeLine text={text} highlight={highlight} />
              {index < lines.length - 1 && '\n'}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

export interface DiffPart {
  text: string;
  tone?: 'added' | 'removed' | 'muted';
}

export function DiffBlock({ parts }: { parts: readonly DiffPart[] }) {
  return (
    <pre className={`${css.block} ${css.diff}`} data-code-block>
      {parts.map(({ text, tone }, index) => (
        <span key={index} data-tone={tone}>
          {text}
        </span>
      ))}
    </pre>
  );
}
