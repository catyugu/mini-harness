import { recordRow } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';

function setup(ctx: Context) {
  ctx.effect(() =>
    ctx.miniMessages.registerRecord('agent-reasoning', 'reasoning', (record, { subscribe }) => {
      const body = document.createElement('p');
      const row = recordRow(record.title, body);
      row.classList.add('assistant-reasoning');
      const render = (entry: typeof record) => {
        body.textContent = Array.isArray(entry.content)
          ? entry.content
              .flatMap((part) => (part.type === 'thinking' && !part.redacted ? [part.thinking] : []))
              .join('\n')
          : (entry.streams?.text ?? '');
      };
      render(record);
      subscribe(render);
      return row;
    }),
  );
}

export default { inject: ['miniMessages'], apply: setup };
