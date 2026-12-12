import type { BrowserProfile } from '@mini-harness/transport/client-bootstrap';
import type { Observable } from './observable.ts';

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniBrowserProfile: {
      apply(profile: BrowserProfile): Promise<ReadonlyMap<string, unknown>>;
      refresh(): Promise<void>;
      readonly failures: Observable<ReadonlyMap<string, string>>;
    };
  }
  interface Events {
    'browser/error'(error: Error): void;
  }
}
