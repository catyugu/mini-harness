import type { Context } from '@mini-harness/cordis';
import { entryFiber } from '@mini-harness/cordis-loader';
import { entryAddress } from '@mini-harness/scopes';
import type { RecordOwner } from '@mini-harness/record-presentation';

export function recordOwner(context: Context): RecordOwner {
  const entry = entryFiber(context);
  if (!entry) {
    const id = 'fiber-' + context.fiber.uid;
    return { pluginId: id, instanceId: id };
  }
  const { id, scope } = entryAddress(entry);
  return { pluginId: id, instanceId: scope ? scope + '/' + id : id };
}
