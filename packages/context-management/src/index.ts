import type { ContextState } from './shared/state.ts';
export {
  ConfigSchema,
  ratioIssue,
  type ContextSettings,
  type ContextState,
  type TokenTotals,
} from './shared/state.ts';
export { contextEndpoints, contextRemote } from './shared/endpoints.ts';

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessContextManagement: {
      compact(id: string): Promise<boolean>;
      inspect(id: string): ContextState;
      configure(id: string, value: unknown): void;
    };
  }
}
