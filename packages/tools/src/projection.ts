import { isTextImageContent, type NativeToolMessage } from '@mini-harness/llm/api';
import { scopeTarget, type ScopeKey } from '@mini-harness/plugin-api/scopes';
import type { Context } from 'mini-harness/cordis';

export interface ToolProjection {
  sessionId: string;
  tool: string;
  content: NativeToolMessage['content'];
}

declare module 'mini-harness/cordis' {
  interface Events {
    'tools/projection'(projection: ToolProjection): NativeToolMessage['content'] | undefined;
  }
}

export function projectTool(ctx: Context, scope: ScopeKey | undefined, projection: ToolProjection) {
  let { content } = projection;
  for (const { context, callback } of ctx.events.listeners('tools/projection', scopeTarget(ctx, scope))) {
    try {
      const result = callback(structuredClone({ ...projection, content }));
      if (result === undefined) continue;
      if (!isTextImageContent(result)) throw new Error('Invalid tool projection');
      content = structuredClone(result);
    } catch (error) {
      context.logger.warn('Tool projection failed: %s', String(error));
    }
  }
  return content;
}
