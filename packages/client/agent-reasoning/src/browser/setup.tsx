import './style.css';
import { Icon } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';

function setup(ctx: Context) {
  ctx.miniMessages.registerRecord('agent-reasoning', 'reasoning', function Reasoning({ record }) {
    const text = Array.isArray(record.content)
      ? record.content
          .flatMap((part) => (part.type === 'thinking' && !part.redacted ? [part.thinking] : []))
          .join('\n')
      : (record.streams?.text ?? '');
    return (
      <details className="assistant-reasoning ui-record ui-disclosure">
        <summary>
          <Icon name="chevron" />
          <span className="ui-record-label">{record.title}</span>
        </summary>
        <p className="ui-record-body">{text}</p>
      </details>
    );
  });
}

export default { inject: ['miniMessages'], apply: setup };
