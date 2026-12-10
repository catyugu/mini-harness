import type { BrowserProfile } from '@mini-harness/transport/client-bootstrap';

declare module 'mini-harness/cordis' {
  interface Context {
    miniBrowserProfile: {
      apply(profile: BrowserProfile): Promise<ReadonlyMap<string, unknown>>;
      refresh(): Promise<void>;
      failure(id: string): string | undefined;
    };
  }
  interface Events {
    'browser/plugin-failures'(): void;
    'browser/error'(error: Error): void;
  }
}
