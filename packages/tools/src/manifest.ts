import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { ToolRegistry } from './registry.ts';
import { readToolRecord } from './shared/record.ts';
import { projectTool } from './projection.ts';

export const metadata: PluginInfo = {
  title: 'Tools',
  description: 'Scoped tool registration and execution',
  browser: 'packages/tools/src/browser/setup.js',
  browserStyles: ['packages/tools/src/browser/style.css'],
};

const plugin: Plugin.Object = {
  provide: ['harnessTools'],
  apply(ctx) {
    ctx.provide('harnessTools', new ToolRegistry().service());
    ctx.on('conversation/record-projection', ({ record, sessionId, scope }) => {
      const tool = readToolRecord(record);
      if (tool?.content !== undefined)
        return projectTool(ctx, scope, { sessionId, tool: tool.name, content: tool.content });
    });
  },
};

export default plugin;
