export const shellIds = ['sh', 'bash', 'pwsh', 'powershell', 'cmd'] as const;
export type ShellDialect = (typeof shellIds)[number];
export const defaultShell = 'auto';
export type ShellSetting = ShellDialect | typeof defaultShell;

/** Interpreter discovery result shown in Settings. */
export interface ShellInfo {
  id: ShellDialect;
  title: string;
  executable?: string;
}
