export const shellIds = ['sh', 'bash', 'pwsh', 'powershell', 'cmd'] as const;
export type ShellDialect = (typeof shellIds)[number];
export const defaultShell = 'auto';
export type ShellSetting = ShellDialect | typeof defaultShell;

/** What Settings and the `shell` tool report about one interpreter. */
export interface ShellInfo {
  id: ShellDialect;
  title: string;
  available: boolean;
  executable?: string;
}
