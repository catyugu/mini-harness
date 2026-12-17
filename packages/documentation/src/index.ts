import type { Context } from '@mini-harness/cordis';
import type { ToolDefinition } from '@mini-harness/tools';
import { lookup } from './lookup.ts';

export const inject = ['harnessTools'];

export function apply(ctx: Context) {
  const tool: ToolDefinition<{ path?: string }> = {
    name: 'documentation',
    access: 'always',
    label: 'Documentation / 文档',
    description:
      'Start local plugin development here. Call {} for bilingual recipes, then copy a path to read an installed example or public declaration. Offline; no live state or commands. ' +
      '开发本地插件先用空参数查看双语任务目录，再按返回地址查阅当前版本的示例与公开声明。不查询运行状态或执行命令。',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', maxLength: 512 } },
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    execute({ path = '' }, { signal }) {
      return lookup(path, ctx.get('harnessLocale')?.preference, signal);
    },
  };
  ctx.harnessTools.register(tool);
}
