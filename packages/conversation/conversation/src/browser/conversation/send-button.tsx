import { useSyncExternalStore } from 'react';
import { IconButton } from '@mini-harness/ui-components';
import type { ComposerModel } from '../composer-api.ts';
import type { RunProjection } from '../run-projection-api.ts';

export function SendButton({
  model,
  runs,
  label = 'Send',
}: {
  model: ComposerModel;
  runs: RunProjection;
  label?: string;
}) {
  const draft = useSyncExternalStore(model.subscribe, model.draft);
  const state = useSyncExternalStore(runs.subscribe, runs.get);
  const disabled =
    draft.loading ||
    draft.awaitingAcceptance ||
    state.history.state === 'loading' ||
    state.mutating ||
    Boolean(draft.revision && draft.revision.expectedLeafId !== state.history.data?.leafId);
  return (
    <IconButton
      id="send"
      name="send"
      label={label}
      type="submit"
      data-variant="primary"
      disabled={disabled}
    />
  );
}
