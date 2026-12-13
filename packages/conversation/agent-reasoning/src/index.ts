import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Context } from '@catyugu/mini-harness/cordis';
import { reasoningRecords } from './reasoning.ts';

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/agent-reasoning/frontend/web');
  ctx.on('runs/agent-event', reasoningRecords());
}
