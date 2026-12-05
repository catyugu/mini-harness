import type { Context } from 'mini-harness/cordis';
import { isTextImageContent, type NativeToolMessage, type ToolCallPart } from '@mini-harness/llm/api';
import type { RecordPublisher, SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import { toolRecordOwner, type ToolDisplay } from './shared/tool-record.ts';
import { transcriptMessage } from './transcript.ts';

export interface ToolProjection {
  sessionId: string;
  tool: string;
  content: NativeToolMessage['content'];
}

export type ToolActivity =
  | { type: 'progress'; content?: NativeToolMessage['content'] }
  | { type: 'output'; text: string; channel: string };

type ToolProjectionHandler = (projection: ToolProjection) => NativeToolMessage['content'] | undefined;

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/tool-projection': ToolProjectionHandler;
    'runs/tool-activity'(
      this: Context,
      source: Readonly<{ sessionId: string; runId: string }>,
      call: ToolCallPart,
      activity: ToolActivity,
      records: RecordPublisher,
    ): void;
  }
}

function projectTool(target: Context, projection: ToolProjection) {
  let { content } = projection;
  for (const { context, callback } of target.events.listeners('conversation/tool-projection', target)) {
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

export interface ToolPresentation {
  result(
    target: Context,
    sessionId: string,
    log: SessionLogReader,
    entry: SessionEntry,
    runId: string,
    message: NativeToolMessage,
  ): SessionDisplayRecord;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessToolPresentation: ToolPresentation;
  }
}

function toolRecordId(runId: string, callId: string) {
  return toolRecordOwner + ':' + JSON.stringify([runId, callId]);
}

function toolRecord(runId: string, callId: string, content: ToolDisplay): SessionDisplayRecord {
  return {
    type: 'record',
    id: toolRecordId(runId, callId),
    plugin: toolRecordOwner,
    instanceId: toolRecordOwner,
    kind: content.name,
    title: content.name,
    content,
  };
}

function toolArguments(log: SessionLogReader, entry: SessionEntry, runId: string, callId: string) {
  for (let id = entry.parentId; id !== null; ) {
    const parent = log.entry(id);
    if (!parent) break;
    const data = transcriptMessage(parent);
    if (data?.runId === runId && data.message.role === 'assistant') {
      const call = data.message.content.find((part) => part.type === 'toolCall' && part.id === callId);
      if (call?.type === 'toolCall') return call.arguments;
    }
    id = parent.parentId;
  }
}

const presentation: ToolPresentation = {
  result(target, sessionId, log, entry, runId, message) {
    const { details, detailKeys, toolName, toolCallId, state, content, elapsedMs } = message;
    return toolRecord(runId, toolCallId, {
      name: toolName,
      state,
      content: projectTool(target, { sessionId, tool: toolName, content }),
      arguments: toolArguments(log, entry, runId, toolCallId),
      elapsedMs,
      details:
        details && detailKeys
          ? Object.fromEntries(
              detailKeys.filter((key) => Object.hasOwn(details, key)).map((key) => [key, details[key]]),
            )
          : undefined,
    });
  },
};

export const metadata = {
  title: 'Tool presentation',
  description: 'Publish foreground tool results and output as conversation records.',
  browser: 'packages/conversation/src/browser/tool-record.js',
};

export default {
  provide: ['harnessToolPresentation'],
  apply(ctx: Context) {
    ctx.provide('harnessToolPresentation', presentation);
    ctx.on('runs/tool-activity', function ({ sessionId, runId }, call, activity, records) {
      if (activity.type === 'output') {
        records.append(toolRecordId(runId, call.id), activity.channel, activity.text);
        return;
      }
      const { content } = activity;
      const record = toolRecord(runId, call.id, {
        name: call.name,
        arguments: call.arguments,
        state: 'running',
        content: content && projectTool(this, { sessionId, tool: call.name, content }),
      });
      records.set({ ...record, activity: 'Running ' + record.title + '…' });
    });
  },
};
