import type { Observable } from './observable.ts';

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniBrowserProfile: {
      refresh(): Promise<void>;
      readonly failures: Observable<ReadonlyMap<string, string>>;
    };
  }
  interface Events {
    'browser/error'(error: Error): void;
  }
}
