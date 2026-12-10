import { memo, type ReactNode } from 'react';

const tokens =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\/\/.*$|#.*$)|(\b(?:const|let|var|function|return|export|import|async|await|class|interface|def|fn|if|else|for|while|true|false|null|None|void|public|private)\b)|(\b\d+(?:\.\d+)?\b)/g;

function highlightLine(text: string) {
  if (text.length > 2048) return text;
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    let kind = 'number';
    if (match[1]) kind = 'string';
    else if (match[2]) kind = 'comment';
    else if (match[3]) kind = 'keyword';
    parts.push(
      text.slice(offset, match.index),
      <span key={match.index} className={'syntax-' + kind}>
        {match[0]}
      </span>,
    );
    offset = match.index + match[0].length;
  }
  parts.push(text.slice(offset));
  return parts;
}

export const Source = memo(function Source({ content, highlight }: { content: string; highlight: boolean }) {
  const lines = content.split('\n');
  const shown = lines.slice(0, 5000);
  const truncated = lines.length > shown.length;
  const notice = '… Preview shows the first 5,000 lines.';
  const code = (
    <pre className="file-preview code-block" aria-hidden={highlight || undefined}>
      {shown.map((text, index) => (
        <span key={index} className="source-line" data-line={index + 1}>
          {highlight ? highlightLine(text) : text}
          {index < lines.length - 1 && '\n'}
        </span>
      ))}
      {truncated && notice}
    </pre>
  );
  if (!highlight) return code;
  return (
    <div>
      {code}
      <pre className="file-accessible-source">{truncated ? shown.join('\n') + '\n' + notice : content}</pre>
    </div>
  );
});
