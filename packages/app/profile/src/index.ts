export { bootProfile } from './boot.ts';
export {
  cliModules,
  hostPlacement,
  inspectProfile,
  ensureProfile,
  initializeProfile,
  profileFile,
  recreateProfile,
} from './profile.ts';

export type CliValues = Readonly<Record<string, string | boolean | undefined>>;

export interface CliDeclaration {
  options: Record<
    string,
    { type: 'string' | 'boolean'; description: string; short?: string; value?: string }
  >;
  validate?(values: CliValues): string | undefined;
  /** Return a one-time storage upgrade for the serving process. Run only after proving Home is offline. */
  offlineUpgrade?(home: string): (() => void | Promise<void>) | undefined;
}

type Invocation = {
  shutdown(exitCode?: number): void;
} & (
  | { interactive: false }
  | {
      interactive: true;
      instanceId: string;
      values: CliValues;
      background: boolean;
      signal: AbortSignal;
    }
);

export type LaunchOptions = Invocation & { patches?: readonly string[] };

declare module '@mini-harness/cordis' {
  interface Context {
    harnessLaunch: Readonly<Invocation & { instanceId: string; profile: string; patches: readonly string[] }>;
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
