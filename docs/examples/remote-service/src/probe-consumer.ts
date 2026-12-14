import type { Context } from '@catyugu/mini-harness/cordis';
import { probe } from './probe-contract.ts';

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    exampleProbe: string;
  }
}

export const inject = { 'remote.example/probe': probe };
export const provide = ['exampleProbe'];
export async function apply(ctx: Context) {
  ctx.provide('exampleProbe', await ctx['remote.example/probe'].ping({ value: 'packed contract' }));
}
