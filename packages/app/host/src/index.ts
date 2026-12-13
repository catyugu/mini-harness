export { bootProfile } from './application.ts';
export { lockInstance, requestInstance } from './process.ts';
export {
  dumpProfile,
  ensureProfile,
  initializeProfile,
  profileFile,
  recreateProfile,
  runPackageManager,
} from './profile.ts';

type Invocation = {
  shutdown(exitCode?: number, afterClose?: () => void | Promise<void>): void;
} & (
  | { interactive: false }
  | {
      interactive: true;
      args: readonly string[];
      argv: readonly string[];
      signal: AbortSignal;
    }
);

export type LaunchOptions = Invocation & { patches?: readonly string[] };

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessLaunch: Readonly<
      Invocation & { resolveModule(name: string, conditions?: readonly string[]): string }
    >;
  }
  interface Events {
    'harness/ready'(): void | Promise<void>;
    'harness/start'(): void | Promise<void>;
    'harness/open'(): void | Promise<void>;
    'harness/status'(): string | undefined;
    'harness/seal'(): void;
    'harness/quiesce'(): void | Promise<void>;
    'harness/drain'(): void | Promise<void>;
  }
}
