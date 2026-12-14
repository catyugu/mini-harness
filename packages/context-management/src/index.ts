import type { ContextState } from './shared/state.ts';
export {
  ConfigSchema,
  ratioIssue,
  type ContextSettings,
  type ContextState,
  type TokenTotals,
} from './shared/state.ts';
export { contextRemote } from './shared/endpoints.ts';

declare module '@mini-harness/cordis' {
  interface Context {
    harnessContextManagement: {
      compact(id: string): Promise<'compacted' | 'unchanged' | 'cancelled'>;
      inspect(id: string): ContextState;
      configure(id: string, value: unknown): void;
    };
  }
}
