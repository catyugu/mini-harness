export const shellDialects = {
  sh: 'POSIX Shell (sh)',
  bash: 'Bash',
  pwsh: 'PowerShell 7',
  powershell: 'Windows PowerShell',
  cmd: 'Command Prompt (CMD)',
};
export type ShellDialect = keyof typeof shellDialects;
export const shellIds = Object.keys(shellDialects) as ShellDialect[];
export const defaultShell = 'auto';
