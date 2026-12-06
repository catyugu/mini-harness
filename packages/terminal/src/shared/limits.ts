export const shellLimits = {
  timeoutMs: {
    title: 'Command timeout (ms)',
    description: 'Default command timeout. Agents may override it for individual commands.',
    minimum: 1,
    maximum: 86400000,
    default: 120000,
  },
  approvalTimeoutMs: {
    title: 'Dangerous command approval timeout (ms)',
    description: 'Time to wait for approval in Standard mode before denying the command.',
    minimum: 1,
    maximum: 86400000,
    default: 300000,
  },
  maxOutputBytes: {
    title: 'Output limit (bytes)',
    description:
      'Shell: output beyond this limit per stream is saved to a temporary file. Terminal: maximum size of one text snapshot, which also sets the screen history capacity.',
    minimum: 1,
    maximum: 1048576,
    default: 64000,
  },
};
