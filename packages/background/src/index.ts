import type { ReadonlyData } from '@mini-harness/transport/endpoint';
import type { Work, WorkOutput } from './shared/endpoints.ts';
export {
  backgroundEndpoints,
  backgroundRemote,
  type Work,
  type WorkOutput,
  type OutputChunk,
} from './shared/endpoints.ts';

export interface BackgroundPort {
  list(sessionId: string): readonly ReadonlyData<Work>[];
  output(sessionId: string, id: string, cursor?: number): WorkOutput;
  cancel(sessionId: string, id: string): boolean;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessBackground: BackgroundPort;
  }
  interface Events {
    'background/changed'(sessionId: string): void;
  }
}
