import { Service, type Context } from 'mini-harness/cordis';
import { SlotRegistry } from './registry.ts';

const setup = (ctx: Context) => {
  ctx.provide('miniSlots', Service.track(new SlotRegistry()));
};
export default { inject: [], provide: ['miniSlots'], apply: setup };
