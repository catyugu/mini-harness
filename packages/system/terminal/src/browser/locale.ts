export const en = {
  terminalOutput: 'Terminal output',
  terminalExited: 'Terminal exited',
  noOutput: 'No output before the wait ended',
  truncated: '[Earlier output truncated]',
  exit: 'Exit {code}',
  remainingStdout: '[Remaining stdout: {path}]',
  remainingStderr: '[Remaining stderr: {path}]',
} as const;
export const zh: Record<keyof typeof en, string> = {
  terminalOutput: '终端输出',
  terminalExited: '终端已退出',
  noOutput: '等待结束前没有输出',
  truncated: '[较早的输出已截断]',
  exit: '退出码 {code}',
  remainingStdout: '[其余标准输出：{path}]',
  remainingStderr: '[其余标准错误：{path}]',
};
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    terminal: keyof typeof en;
  }
}
