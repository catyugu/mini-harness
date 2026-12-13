export { bootProfile } from './application.ts';
export { instanceHolder, lockInstance, requestInstance } from './process.ts';
export {
  allowsDetachment,
  dumpProfile,
  ensureProfile,
  initializeProfile,
  profileFile,
  recreateProfile,
  runPackageManager,
} from './profile.ts';

export interface LaunchOptions {
  args?: readonly string[];
  patches?: readonly string[];
  detached?: boolean;
  signal?: AbortSignal;
  announce?(message: string): void;
  shutdown(exitCode?: number): void;
  interactive: boolean;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessLaunch: Readonly<Omit<LaunchOptions, 'patches' | 'args'> & { args: readonly string[] }>;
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
