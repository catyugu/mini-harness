import type { Context } from 'mini-harness/cordis';
import type { ModelChoice, ThinkingLevel, ToolSchema } from './shared/vocabulary.ts';
import {
  validateNativeMessage,
  type InputMeasurement,
  type InputTokenCounts,
  type ModelErrorKind,
  type NativeAssistantMessage,
  type NativeMessage,
  type ToolCallPart,
} from './shared/message.ts';

export * from './shared/message.ts';

export class ModelStreamError extends Error {
  constructor(
    cause: unknown,
    readonly kind: ModelErrorKind | undefined,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

export interface LlmRequest {
  model: ModelChoice;
  systemPrompt: string;
  messages: NativeMessage[];
  tools?: ToolSchema[];
  thinkingLevel?: ThinkingLevel;
  signal: AbortSignal;
  maxTokens?: number;
  inputMeasurement?: InputMeasurement;
}

export type ModelRequestSnapshot = Omit<LlmRequest, 'signal'>;
export type ModelRequestMetadata = Omit<ModelRequestSnapshot, 'messages'>;

export function validateRequestMetadata(request: ModelRequestMetadata) {
  if (
    !request ||
    !request.model ||
    typeof request.model.provider !== 'string' ||
    !request.model.provider ||
    typeof request.model.id !== 'string' ||
    !request.model.id ||
    typeof request.systemPrompt !== 'string' ||
    (request.thinkingLevel !== undefined &&
      !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(request.thinkingLevel)) ||
    (request.maxTokens !== undefined && (!Number.isSafeInteger(request.maxTokens) || request.maxTokens < 1))
  )
    throw new Error('Invalid model request');
  if (request.tools !== undefined) validateToolSchemas(request.tools);
}

export function validateToolSchemas(tools: ToolSchema[]) {
  if (
    !Array.isArray(tools) ||
    tools.some(
      (tool) =>
        !tool ||
        typeof tool.name !== 'string' ||
        typeof tool.description !== 'string' ||
        !tool.parameters ||
        typeof tool.parameters !== 'object' ||
        Array.isArray(tool.parameters),
    )
  )
    throw new Error('Invalid advertised tools');
}

export function validateRequestSnapshot(request: ModelRequestSnapshot) {
  validateRequestMetadata(request);
  if (!Array.isArray(request.messages)) throw new Error('Invalid model request messages');
  const checker = new RequestMessages();
  checker.append(request.messages);
  return checker.complete();
}

/** Incremental tool-call validation for a single linear request context. */
export class RequestMessages {
  private readonly pending = new Map<string, string>();
  private readonly identities = new Set<string>();

  append(messages: Iterable<NativeMessage>) {
    for (const message of messages) {
      validateNativeMessage(message);
      if (message.role === 'toolResult') {
        if (this.pending.get(message.toolCallId) !== message.toolName)
          throw new Error('Unmatched model request tool result');
        this.pending.delete(message.toolCallId);
        continue;
      }
      this.complete();
      if (message.role !== 'assistant') continue;
      for (const part of message.content)
        if (part.type === 'toolCall') {
          if (!part.id || part.id.length > 256 || !part.name || this.identities.has(part.id))
            throw new Error('Duplicate or invalid model request tool call');
          this.identities.add(part.id);
          this.pending.set(part.id, part.name);
        }
    }
  }

  complete() {
    if (this.pending.size) throw new Error('Model request contains unfinished tool calls');
    return this.identities as ReadonlySet<string>;
  }
}

export type LlmEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'thinking-delta'; text: string }
  | { type: 'tool-call'; call: ToolCallPart }
  | { type: 'done'; message: NativeAssistantMessage };
export interface LlmAdapter {
  stream(request: LlmRequest): AsyncIterable<LlmEvent>;
  /** Optional counters for the provider's actual request representation. */
  countInputTokens?(request: LlmRequest): InputTokenCounts | Promise<InputTokenCounts>;
  classifyError?(error: unknown): ModelErrorKind | undefined;
}

import type {
  ModelOptions,
  ModelSelection,
  ModelSummary,
  ProviderModel,
  ResolvedModelOptions,
} from './shared/vocabulary.ts';

export interface ResolvedModel {
  model: ModelChoice;
  capabilities: ProviderModel;
}

/** A provider or adapter contributes its models without exposing connection or credential details. */
export interface ModelSource {
  list(): ModelSummary[];
  available?(): Promise<ModelSummary[]>;
  /** Returns undefined when the choice is absent from this catalog. */
  resolve(choice: ModelChoice): ResolvedModel | undefined;
}

/** One request's selected model definition and transport. Never persist or cache bindings across turns. */
export interface ModelBinding extends ResolvedModel {
  countInputTokens(request: LlmRequest): Promise<InputTokenCounts | undefined>;
  /** Adapter failures throw ModelStreamError; consumer and protocol defects propagate unchanged. */
  stream(request: LlmRequest, emit: (event: LlmEvent) => void): Promise<void>;
}

export interface ModelCatalogPort {
  list(): ModelSummary[];
  resolve(choice: ModelSelection): ModelBinding | undefined;
  available(): Promise<ModelSummary[]>;
  /** Register metadata and adapter together for the caller's activation; early removal cancels selected requests. */
  register(source: ModelSource, adapter: LlmAdapter, priority?: number): () => void;
  /** Contribute transport for the caller's activation, retaining the winning model definition. */
  registerOverride(
    adapter: LlmAdapter & { accepts(model: Readonly<ModelChoice>): boolean },
    priority?: number,
  ): () => void;
}

/** Return the selected binding and effective options, or a reason why selection is unavailable. */
export type ModelSelectionPolicy = (
  scope: Context,
  requested: ModelOptions,
  previous: ResolvedModelOptions | undefined,
) => { binding: ModelBinding; thinkingLevel?: ThinkingLevel } | string;

export interface ModelPreference {
  recent(): ModelChoice | null;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessModels: ModelCatalogPort;
    harnessModelPreference: ModelPreference;
    harnessModelSelection: ModelSelectionPolicy;
  }
  interface Events {
    'models/recent-changed'(): void;
    'models/source-changed'(kind: 'catalog' | 'auth'): void | Promise<void>;
    'models/catalog-changed'(): void | Promise<void>;
    'models/auth-changed'(): void | Promise<void>;
  }
}
