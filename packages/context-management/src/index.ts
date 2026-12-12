import type { Plugin } from '@catyugu/mini-harness/cordis';
import type { ContextState } from './shared/state.ts';
import { Config } from './server/config.ts';
import { setup } from './server/setup.ts';

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessSessions', 'harnessModels', 'harnessTools', 'harnessConversation'],
  provide: ['harnessContextManagement'],
  apply: setup,
};

export default plugin;

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessContextManagement: {
      compact(id: string): Promise<boolean>;
      inspect(id: string): ContextState;
      configure(id: string, value: unknown): void;
    };
  }
}
