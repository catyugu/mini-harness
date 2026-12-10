export const en = {
  loadingInterpreters: 'Loading interpreters…',
  permissions:
    'Commands run with your user permissions. Dangerous commands follow the Approval policy when enabled. This is not a sandbox.',
  defaultInterpreter: 'Default interpreter',
  platformDefault: 'Platform default',
  unavailableSuffix: ' (unavailable)',
  detectedExecutable: 'Detected executable, or type a path to use instead',
  notFound: 'Not found',
  timeoutMs: 'Command timeout (ms)',
  timeoutDescription: 'Default command timeout. Agents may override it for individual commands.',
  maxOutputBytes: 'Output limit (bytes)',
  outputDescription:
    'Shell: output beyond this limit per stream is saved to a temporary file. Terminal: maximum size of one text snapshot, which also sets the screen history capacity.',
  saveConfiguration: 'Save configuration',
  saved: 'Saved.',
  terminalOutput: 'Terminal output',
  terminalExited: 'Terminal exited',
  noOutput: 'No output before the wait ended',
  truncated: '[Earlier output truncated]',
  exit: 'Exit {code}',
  remainingStdout: '[Remaining stdout: {path}]',
  remainingStderr: '[Remaining stderr: {path}]',
} as const;
export const zh: Record<keyof typeof en, string> = {
  loadingInterpreters: '正在加载解释器…',
  permissions: '命令使用你的用户权限运行。启用审批时，危险命令遵循审批策略。此功能不提供沙箱隔离。',
  defaultInterpreter: '默认解释器',
  platformDefault: '平台默认',
  unavailableSuffix: '（不可用）',
  detectedExecutable: '已检测到可执行文件，也可输入替代路径',
  notFound: '未找到',
  timeoutMs: '命令超时（毫秒）',
  timeoutDescription: '默认命令超时时间。智能体可为单条命令覆盖此值。',
  maxOutputBytes: '输出上限（字节）',
  outputDescription:
    'Shell：每个输出流超过上限的内容保存到临时文件。Terminal：单次文本快照的最大大小，也决定屏幕历史容量。',
  saveConfiguration: '保存配置',
  saved: '已保存。',
  terminalOutput: '终端输出',
  terminalExited: '终端已退出',
  noOutput: '等待结束前没有输出',
  truncated: '[较早的输出已截断]',
  exit: '退出码 {code}',
  remainingStdout: '[其余标准输出：{path}]',
  remainingStderr: '[其余标准错误：{path}]',
};
declare module '@mini-harness/ui-slots/browser/api' {
  interface LocaleNamespaceMap {
    terminal: keyof typeof en;
    'terminal-settings': keyof typeof en;
  }
}
