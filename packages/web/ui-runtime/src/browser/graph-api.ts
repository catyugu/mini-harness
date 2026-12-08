import type { BrowserProfile } from '../shared/bootstrap.ts';

declare module 'mini-harness/cordis' {
  interface Context {
    miniBrowserProfile: {
      apply(profile: BrowserProfile): Promise<ReadonlyMap<string, unknown>>;
      failure(id: string): string | undefined;
      failures(): ReadonlyMap<string, string>;
    };
  }
  interface Events {
    'browser/plugin-failures'(): void;
    'browser/error'(error: Error): void;
  }
}
