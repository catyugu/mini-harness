import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import { pluginEntryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import type { Context } from 'mini-harness/cordis';

export function producerId(ctx: Context) {
  return entryAddress(pluginEntryFiber(ctx)).path.join('/');
}
