export const shellIds = ['sh', 'bash', 'pwsh', 'powershell', 'cmd'] as const;
export type ShellDialect = (typeof shellIds)[number];
export const defaultShell = 'auto';
export type ShellSetting = ShellDialect | typeof defaultShell;

export interface TerminalConfig {
  shell: ShellSetting;
  executables?: Partial<Record<ShellDialect, string>>;
  timeoutMs: number;
  maxOutputBytes: number;
}

/** Interpreter discovery result shown in Settings. */
export interface ShellInfo {
  id: ShellDialect;
  title: string;
  executable?: string;
}
