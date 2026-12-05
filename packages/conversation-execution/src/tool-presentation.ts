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

type ToolProjectionHandler = (projection: ToolProjection) => NativeToolMessage['content'] | undefined;

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/tool-projection': ToolProjectionHandler;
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
  show(
    target: Context,
    sessionId: string,
    records: RecordPublisher,
    runId: string,
    call: ToolCallPart,
    content?: NativeToolMessage['content'],
  ): void;
  write(records: RecordPublisher, runId: string, callId: string, text: string, channel: string): void;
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
  show(target, sessionId, records, runId, call, content) {
    const record = toolRecord(runId, call.id, {
      name: call.name,
      arguments: call.arguments,
      state: 'running',
      content: content && projectTool(target, { sessionId, tool: call.name, content }),
    });
    records.set({ ...record, activity: 'Running ' + record.title + '…' });
  },
  write(records, runId, callId, text, channel) {
    records.append(toolRecordId(runId, callId), channel, text);
  },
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
  },
};
