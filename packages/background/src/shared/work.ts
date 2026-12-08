import type { ToolResult, ToolUpdate } from '@mini-harness/tools/api';

export type Work = {
  id: string;
  tool: string;
  name: string;
  arguments: Record<string, unknown>;
  state: 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  createdAt: string;
  startedAt: string | undefined;
  finishedAt: string | undefined;
  cancellationRequested: boolean;
  outputCursor: number;
  error: string | undefined;
  progress: ToolUpdate | undefined;
  result: { content: string[]; toolState: ToolResult['state']; details: Record<string, unknown> } | undefined;
};

export type OutputChunk = {
  start: number;
  end: number;
  channel: string;
  text: string;
};

export type WorkOutput = {
  cursor: number;
  truncated: boolean;
  chunks: OutputChunk[];
};
