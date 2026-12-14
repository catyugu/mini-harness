import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Context } from '@mini-harness/cordis';
import { reasoningRecords } from './reasoning.ts';

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/agent-reasoning/frontend/browser');
  ctx.on('runs/agent-event', reasoningRecords());
}
