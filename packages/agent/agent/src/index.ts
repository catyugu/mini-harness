import type { ModelFailure, ModelRequestLifecycle } from '@mini-harness/model-request';
import type { ModelRequestSnapshot, ModelBinding, NativeAssistantMessage } from '@mini-harness/llm';
import type { ResolvedTool } from '@mini-harness/tools';
import type { ToolExecution, ToolScheduler } from '@mini-harness/tool-execution';

export interface AgentTurn {
  binding: ModelBinding;
  request: ModelRequestSnapshot;
  tools: ReadonlyMap<string, ResolvedTool>;
  bindTool: ToolExecution['bind'];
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
  scheduleTools: ToolScheduler;
  execution: Omit<ToolExecution, 'signal' | 'bind'>;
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

declare module '@mini-harness/cordis' {
  interface Context {
    harnessAgent: AgentPort;
  }
}
