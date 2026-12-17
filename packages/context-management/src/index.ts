import type { ContextState } from './shared.ts';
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
