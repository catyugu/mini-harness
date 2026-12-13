export interface LaunchOptions {
  flags?: readonly string[];
  patches?: readonly string[];
  detached?: boolean;
  signal?: AbortSignal;
  token?: string;
  announce?(message: string): void;
  shutdown(exitCode?: number): void;
  interactive: boolean;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessLaunch: LaunchOptions;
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
