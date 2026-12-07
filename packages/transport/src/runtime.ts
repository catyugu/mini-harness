import type { Context } from 'mini-harness/cordis';
import { ProjectionChanges } from './projections.ts';

export default {
  provide: ['harnessChanges'],
  apply(ctx: Context) {
    ctx.provide('harnessChanges', new ProjectionChanges());
  },
};

export const metadata = {
  title: 'Transport',
  description: 'Notify the browser when server data changes.',
};
