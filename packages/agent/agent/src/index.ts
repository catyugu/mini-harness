import { Type } from 'typebox';
import { publicConfigSchema } from '@mini-harness/plugin-api/config-schema';
import type { ModelFailure, ModelRequestLifecycle } from '@mini-harness/llm/request';
import type { ModelRequestSnapshot, ModelBinding, NativeAssistantMessage } from '@mini-harness/llm';
import type { ResolvedTool } from '@mini-harness/tools';
import type { ToolExecution, ToolExecutor } from '@mini-harness/tools/execution';

export interface AgentTurn {
  binding: ModelBinding;
  request: ModelRequestSnapshot;
  executeTools: ToolExecutor;
  tools: ReadonlyMap<string, ResolvedTool>;
  execution: Omit<ToolExecution, 'signal'>;
  /** Observe each request version and its attempts for this turn. */
  onRequest?: ModelRequestLifecycle;
  /** Repair the actual failed request within this turn, or decline recovery. */
  recover?(
    request: ModelRequestSnapshot,
    failure: ModelFailure,
  ): ModelRequestSnapshot | undefined | Promise<ModelRequestSnapshot | undefined>;
}

export type AgentEvent =
  | { type: 'assistant-start' }
  | { type: 'delta'; text: string }
  | { type: 'thinking'; text: string }
  | {
      type: 'assistant';
      message: NativeAssistantMessage;
      diagnostic?: {
        code: 'invalid-tool-calls';
        message: NativeAssistantMessage;
      };
    };

export type AgentRun = {
  signal: AbortSignal;
  onEvent?(event: AgentEvent): void;
  retry?(failure: ModelFailure): number | undefined | Promise<number | undefined>;
  /** The caller owns the context and supplies a complete turn. */
  prepare(turn: number): AgentTurn | Promise<AgentTurn>;
  /** Return true when new input requires another turn. */
  afterTurn?(): boolean | Promise<boolean>;
};

export interface AgentPort {
  run(input: AgentRun): Promise<NativeAssistantMessage>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessAgent: AgentPort;
  }
}

export const turnLimit = { minimum: 1, maximum: 1024, default: 128 };

export const ConfigSchema = publicConfigSchema(
  Type.Object({ maxTurns: Type.Integer(turnLimit) }, { additionalProperties: false }),
);
