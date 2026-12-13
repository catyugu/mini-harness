import { defineConfig } from '@catyugu/mini-harness/plugin-api/configuration';
import type { Context } from '@catyugu/mini-harness/cordis';

export interface Greeting {
  greet(name: string): string;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    exampleGreeting: Greeting;
    exampleSuffix?: string;
  }
}

export const Config = defineConfig({
  type: 'object',
  properties: { prefix: { type: 'string', default: 'Hello' } },
  additionalProperties: false,
});

export const provide = ['exampleGreeting'];
export function apply(ctx: Context, config: { prefix: string }) {
  ctx.provide('exampleGreeting', { greet: (name: string) => config.prefix + ', ' + name });
}
