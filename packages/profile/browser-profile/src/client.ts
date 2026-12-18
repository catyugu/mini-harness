import type { Observable } from '@mini-harness/ui-runtime';
import type { PublicPluginConfig } from './shared.ts';

export type BrowserConfigSource = Observable<PublicPluginConfig | undefined>;

declare module '@mini-harness/cordis' {
  interface Context {
    miniBrowserProfile: {
      refresh(): Promise<void>;
      readonly failures: Observable<ReadonlyMap<string, string>>;
    };
    /** Read-only projection of active Host Entries, independent of their Client modules. */
    miniConfig: {
      resolve(id: string): BrowserConfigSource;
    };
  }
}
