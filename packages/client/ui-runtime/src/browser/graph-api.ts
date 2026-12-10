import type { BrowserBootstrap, BrowserProfile } from '@mini-harness/transport/client-bootstrap';

declare module 'mini-harness/cordis' {
  interface Context {
    miniBrowserProfile: {
      apply(profile: BrowserProfile): Promise<ReadonlyMap<string, unknown>>;
      failure(id: string): string | undefined;
      settings(): BrowserBootstrap['settings'];
    };
  }
  interface Events {
    'browser/plugin-failures'(): void;
    'browser/error'(error: Error): void;
  }
}
