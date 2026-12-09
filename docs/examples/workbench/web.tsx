import { useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ComposerModel } from 'mini-harness/conversation/composer';
import type { RunProjection } from 'mini-harness/conversation/run-projection';
import { Button } from 'mini-harness/ui-components';
import type { SlotViewProps } from 'mini-harness/ui-slots';

export const inject = ['miniSlots', 'miniComposer', 'miniRunProjection'];

function Workbench({
  model,
  runs,
  signal,
  subscribeHistory,
}: SlotViewProps & {
  model: ComposerModel;
  runs: RunProjection;
  subscribeHistory(listener: () => void): () => void;
}) {
  const { text } = useSyncExternalStore(model.subscribe, model.draft);
  const history = useSyncExternalStore(subscribeHistory, () => runs.get().history);
  return (
    <main>
      <h1>Example workbench</h1>
      <div>
        {history?.timeline.map(
          (entry) =>
            entry.type === 'message' && (
              <p key={entry.id}>
                {entry.role === 'user'
                  ? entry.text
                  : entry.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ')}
              </p>
            ),
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!signal.aborted) void model.send();
        }}
      >
        <textarea
          aria-label="Workbench input"
          value={text}
          onChange={({ currentTarget }) => {
            if (!signal.aborted) model.setText(currentTarget.value);
          }}
        />
        <Button type="submit">Send</Button>
      </form>
    </main>
  );
}

export function apply(ctx: Context) {
  const { miniComposer: model, miniRunProjection: runs } = ctx;
  const subscribeHistory = (listener: () => void) => runs.subscribe(['history'], listener);
  ctx.miniSlots.register(
    'app.root',
    function WorkbenchContribution(props) {
      return <Workbench {...props} model={model} runs={runs} subscribeHistory={subscribeHistory} />;
    },
    { key: 'layout' },
  );
}
