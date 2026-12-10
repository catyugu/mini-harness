export interface DiffPart {
  text: string;
  tone?: 'added' | 'removed' | 'muted';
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
