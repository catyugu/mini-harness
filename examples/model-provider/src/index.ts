import type { Context } from '@catyugu/mini-harness/cordis';
import { adapter, source } from './echo.ts';

export const inject = ['harnessModels'];

export function apply(ctx: Context) {
  ctx.harnessModels.register(source, adapter);
}
