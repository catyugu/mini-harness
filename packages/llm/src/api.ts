import type { ImagePart, ModelChoice, ThinkingLevel, ToolSchema } from './vocabulary.ts';

/** Harness-owned transcript. Provider details stay opaque outside the adapter. */
export interface TextPart {
  type: 'text';
  text: string;
  textSignature?: string;
}
export interface ThinkingPart {
  type: 'thinking';
  thinking: string;
  thinkingSignature?: string;
  redacted?: boolean;
}
export interface ToolCallPart {
  type: 'toolCall';
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  thoughtSignature?: string;
  namespace?: string;
  argumentsError?: string;
}
export type NativeContent = TextPart | ImagePart | ThinkingPart | ToolCallPart;

export function isTextImageContent(value: unknown): value is (TextPart | ImagePart)[] {
  return (
    Array.isArray(value) &&
    value.every((part) =>
      part?.type === 'text'
        ? typeof part.text === 'string'
        : part?.type === 'image' && typeof part.data === 'string' && typeof part.mimeType === 'string',
    )
  );
}
export interface NativeUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cacheWriteSupported?: true;
  cacheWrite1h?: number;
  reasoning?: number;
  cost?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
    totalFromProvider?: boolean;
  };
}
export interface NativeUserMessage {
  role: 'user';
  content: (TextPart | ImagePart)[];
  timestamp: number;
}
export type ModelErrorKind = 'context-overflow' | 'image-limit' | 'transient' | 'permanent';

export class ModelStreamError extends Error {
  constructor(
    cause: unknown,
    readonly kind: ModelErrorKind,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

export interface InputTokenCounts {
  system: number;
  tools: number;
  messages: number;
}

/** Counts and usable input capacity for a prepared model request. */
export interface InputMeasurement extends InputTokenCounts {
  window: number;
  budget: number;
  estimated: boolean;
  /** Total input estimate before applying provider usage calibration. */
  uncalibratedTokens?: number;
}

export interface ModelAttemptMetrics {
  elapsedMs: number;
  firstTokenMs?: number;
  usage?: NativeUsage;
}

const assistantStopReasons = ['stop', 'length', 'toolUse', 'error', 'aborted'] as const;

export interface NativeAssistantMessage {
  role: 'assistant';
  content: (TextPart | ThinkingPart | ToolCallPart)[];
  timestamp: number;
  provider?: string;
  model?: string;
  usage?: NativeUsage;
  stopReason: (typeof assistantStopReasons)[number];
  /** Optional diagnostic for error or aborted responses; never determines the terminal state. */
  errorMessage?: string;
  /** Classification of an error response, when the adapter knows it. */
  errorKind?: ModelErrorKind;
  /** JSON-only continuation/signature metadata interpreted exclusively by the LLM adapter. */
  providerData?: Record<string, unknown>;
}
export function assistantFailed(message: NativeAssistantMessage) {
  return message.stopReason === 'error' || message.stopReason === 'aborted';
}

export const toolResultStates = ['finished', 'error', 'skipped', 'denied', 'cancelled'] as const;
export type ToolResultState = (typeof toolResultStates)[number];

export interface NativeToolMessage {
  role: 'toolResult';
  toolCallId: string;
  toolName: string;
  content: (TextPart | ImagePart)[];
  timestamp: number;
  state: ToolResultState;
  details?: Record<string, unknown>;
  /** Fields of details selected by the producing tool for its consumers' presentation. */
  detailKeys?: readonly string[];
  elapsedMs?: number;
}
export type NativeMessage = NativeUserMessage | NativeAssistantMessage | NativeToolMessage;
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

import type { ModelSelection, ModelSummary, ProviderModel } from './vocabulary.ts';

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
  stream(request: LlmRequest, emit: (event: LlmEvent) => void): Promise<void>;
}

export interface ModelCatalogPort {
  list(): ModelSummary[];
  resolve(choice: ModelSelection): ModelBinding | undefined;
  available(): Promise<ModelSummary[]>;
  /** Register model metadata and its adapter together, with one scope, priority and lifetime. */
  register(source: ModelSource, adapter: LlmAdapter, priority?: number): () => void;
  /** Override transport at the nearest scope and highest priority, retaining the model definition. */
  registerOverride(
    adapter: LlmAdapter & { accepts(model: Readonly<ModelChoice>): boolean },
    priority?: number,
  ): () => void;
}

export function validateNativeMessage(message: NativeMessage) {
  if (
    !message ||
    !['user', 'assistant', 'toolResult'].includes(message.role) ||
    !Number.isFinite(message.timestamp)
  )
    throw new Error('Invalid session message');
  if (message.role !== 'assistant') {
    if (!isTextImageContent(message.content)) throw new Error('Invalid session message content');
  } else {
    if (
      !assistantStopReasons.includes(message.stopReason) ||
      (message.errorMessage !== undefined &&
        (!assistantFailed(message) || typeof message.errorMessage !== 'string')) ||
      (message.errorKind !== undefined &&
        (message.stopReason !== 'error' ||
          !['context-overflow', 'image-limit', 'transient', 'permanent'].includes(message.errorKind)))
    )
      throw new Error('Invalid assistant termination');
    if (!Array.isArray(message.content)) throw new Error('Invalid session message content');
    for (const block of message.content) {
      if (!block || typeof block !== 'object') throw new Error('Invalid session message content');
      switch (block.type) {
        case 'text':
          if (typeof block.text !== 'string') throw new Error('Invalid text content');
          break;
        case 'thinking':
          if (typeof block.thinking !== 'string') throw new Error('Invalid reasoning content');
          break;
        case 'toolCall':
          if (
            typeof block.id !== 'string' ||
            typeof block.name !== 'string' ||
            !block.arguments ||
            typeof block.arguments !== 'object' ||
            Array.isArray(block.arguments)
          )
            throw new Error('Invalid tool call');
          break;
        default:
          throw new Error('Unknown session content type');
      }
    }
  }
  if (
    message.role === 'toolResult' &&
    (typeof message.toolCallId !== 'string' ||
      typeof message.toolName !== 'string' ||
      !toolResultStates.includes(message.state) ||
      (message.detailKeys !== undefined &&
        (!Array.isArray(message.detailKeys) || !message.detailKeys.every((key) => typeof key === 'string'))))
  )
    throw new Error('Invalid tool result');
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessModels: ModelCatalogPort;
  }
  interface Events {
    'models/source-changed'(kind: 'catalog' | 'auth'): void | Promise<void>;
    'models/catalog-changed'(): void | Promise<void>;
  }
}
