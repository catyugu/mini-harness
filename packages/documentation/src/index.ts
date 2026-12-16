import type { Context } from '@mini-harness/cordis';
import type { ProfileConfigurationStore } from '@mini-harness/cordis-include/profile';
import type { ToolDefinition } from '@mini-harness/tools';
import { lookup } from './lookup.ts';

export const inject = ['harnessTools'];

export function apply(ctx: Context) {
  const tool: ToolDefinition<{ path?: string }> = {
    name: 'documentation',
    access: 'always',
    label: 'Documentation / 文档',
    description:
      'Read installed mini-harness guides, complete plugin examples and public TypeScript contracts offline. ' +
      'Start here before extending mini-harness. For a new tool: en/cookbook/adding-a-tool. ' +
      '查阅当前版本的指南、插件示例和公开声明。添加工具从 zh/cookbook/adding-a-tool 开始。' +
      'Use an empty call for the index. This does not inspect live state or run commands.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', maxLength: 512 } },
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    async execute({ path = '' }, { signal }) {
      const profile: ProfileConfigurationStore | undefined = ctx.get('harnessProfile');
      const config: unknown = profile?.entries().find(({ id }) => id === 'locale')?.declaration.config;
      const preference =
        config && typeof config === 'object' && 'preference' in config ? config.preference : undefined;
      return lookup(path, preference, signal);
    },
  };
  ctx.harnessTools.register(tool);
}
