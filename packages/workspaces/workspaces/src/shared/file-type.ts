export const extension = (name: string) =>
  name
    .split('/')
    .at(-1)
    ?.match(/\.([^.]*)$/)?.[1]
    ?.toLowerCase() ?? '';
export const codeExtensions = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'py',
  'rs',
  'go',
  'c',
  'cpp',
  'h',
  'hpp',
  'java',
  'cs',
  'css',
  'html',
  'json',
  'yaml',
  'yml',
  'toml',
  'sh',
  'sql',
]);
