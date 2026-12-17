import { contributeFrontend } from '@mini-harness/frontend-contribution';
import type { Context } from '@mini-harness/cordis';
import { reasoningRecords } from './reasoning.ts';

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/agent-reasoning/frontend/browser');
  ctx.on('runs/agent-event', reasoningRecords);
}
