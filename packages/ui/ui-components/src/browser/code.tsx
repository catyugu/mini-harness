export interface DiffPart {
  text: string;
  tone?: 'added' | 'removed' | 'muted';
}

export function diffBlock(parts: Iterable<DiffPart>) {
  const block = document.createElement('pre');
  block.className = 'code-block ui-diff';
  for (const { text, tone } of parts) {
    const span = document.createElement('span');
    if (tone) span.dataset.tone = tone;
    span.textContent = text;
    block.append(span);
  }
  return block;
}

export function DiffBlock({ parts }: { parts: readonly DiffPart[] }) {
  return (
    <pre className="code-block ui-diff">
      {parts.map(({ text, tone }, index) => (
        <span key={index} data-tone={tone}>
          {text}
        </span>
      ))}
    </pre>
  );
}
