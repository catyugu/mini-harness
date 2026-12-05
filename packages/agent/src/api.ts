import type { ModelFailure } from '@mini-harness/llm/request';
import type {
  LlmRequest,
  ModelRequestSnapshot,
  ModelBinding,
  ModelAttemptMetrics,
  ToolCallPart,
  NativeAssistantMessage,
} from '@mini-harness/llm/api';
import type { ResolvedTool } from '@mini-harness/tools/api';
import type { ToolCallbacks, ToolExecutor, ToolProtocol } from '@mini-harness/tools/execution';

export interface AgentTurn {
  binding: ModelBinding;
  request: ModelRequestSnapshot;
  executeTools: ToolExecutor;
  protocol?: ToolProtocol;
  tools: ReadonlyMap<string, ResolvedTool>;
  execution: ToolCallbacks;
  /** Repair the actual failed request within this turn, or decline recovery. */
  recover?(
    request: LlmRequest,
    failure: ModelFailure,
  ): LlmRequest | undefined | Promise<LlmRequest | undefined>;
}

export type AgentEvent =
  | { type: 'phase'; phase: 'model' | 'tools'; turn: number }
  | { type: 'request'; request: ModelRequestSnapshot }
  | { type: 'model-attempt'; metrics: ModelAttemptMetrics }
  | { type: 'assistant-start' }
  | { type: 'delta'; text: string }
  | { type: 'thinking'; text: string }
  | {
      type: 'assistant';
      message: NativeAssistantMessage;
      diagnostic?: {
        code: 'executor-response' | 'invalid-tool-calls';
        message: NativeAssistantMessage;
      };
    };

export type AgentRun = {
  signal: AbortSignal;
  onEvent?(event: AgentEvent): void;
  retry?(failure: ModelFailure): number | undefined | Promise<number | undefined>;
  /** The caller owns the context and supplies a complete turn. */
  prepare(turn: number): AgentTurn | Promise<AgentTurn>;
  afterTurn?(
    calls: readonly ToolCallPart[],
  ): 'continue' | 'restart' | void | Promise<'continue' | 'restart' | void>;
};

export interface AgentPort {
  run(input: AgentRun): Promise<NativeAssistantMessage>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessAgent: AgentPort;
  }
}
