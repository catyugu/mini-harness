import type { Static } from 'typebox';
import { isThinkingLevel } from './schema.ts';
import type {
  ImagePart,
  ModelChoice,
  ThinkingLevel,
  ToolSchema,
  TextPartSchema,
  ThinkingPartSchema,
  ToolCallPartSchema,
} from './schema.ts';

/** Harness-owned transcript. Provider details stay opaque outside the adapter. */
export type TextPart = Readonly<Static<typeof TextPartSchema>>;
export type ThinkingPart = Readonly<Static<typeof ThinkingPartSchema>>;
export type ToolCallPart = Readonly<Omit<Static<typeof ToolCallPartSchema>, 'arguments'>> & {
  readonly arguments: Readonly<Record<string, unknown>>;
};
export type NativeContent = TextPart | ImagePart | ThinkingPart | ToolCallPart;

export function isTextImageContent(value: unknown): value is (TextPart | ImagePart)[] {
  if (!Array.isArray(value)) return false;
  for (const part of value) {
    if (part?.type === 'text' && typeof part.text === 'string') continue;
    if (part?.type === 'image' && typeof part.data === 'string' && typeof part.mimeType === 'string')
      continue;
    return false;
  }
  return true;
}
export interface NativeUsage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly totalTokens: number;
  readonly cacheWriteSupported?: true;
  readonly cacheWrite1h?: number;
  readonly reasoning?: number;
  readonly cost?: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    readonly total: number;
    readonly totalFromProvider?: boolean;
  };
}
export interface NativeUserMessage {
  readonly role: 'user';
  readonly content: readonly (TextPart | ImagePart)[];
  readonly timestamp: number;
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
  readonly role: 'assistant';
  readonly content: readonly (TextPart | ThinkingPart | ToolCallPart)[];
  readonly timestamp: number;
  readonly provider?: string;
  readonly model?: string;
  readonly usage?: NativeUsage;
  readonly stopReason: (typeof assistantStopReasons)[number];
  /** Optional diagnostic for error or aborted responses; never determines the terminal state. */
  readonly errorMessage?: string;
  /** Classification of an error response, when the adapter knows it. */
  readonly errorKind?: ModelErrorKind;
  /** JSON-only continuation/signature metadata interpreted exclusively by the LLM adapter. */
  readonly providerData?: Readonly<Record<string, unknown>>;
}
export function assistantFailed(message: NativeAssistantMessage) {
  return message.stopReason === 'error' || message.stopReason === 'aborted';
}

export const toolResultStates = ['finished', 'error', 'skipped', 'denied', 'cancelled'] as const;
export type ToolResultState = (typeof toolResultStates)[number];

export interface NativeToolMessage {
  readonly role: 'toolResult';
  readonly toolCallId: string;
  readonly toolName: string;
  readonly content: readonly (TextPart | ImagePart)[];
  readonly timestamp: number;
  readonly state: ToolResultState;
}
export type NativeMessage = NativeUserMessage | NativeAssistantMessage | NativeToolMessage;

export function imageInputError(
  capabilities: Pick<ProviderModel, 'input'>,
  count: number,
): string | undefined {
  if (count && !capabilities.input.includes('image'))
    return 'The selected model does not support image input. Choose an image-capable model and retry.';
}

export function prepareModelMessages(
  capabilities: ProviderModel,
  messages: NativeMessage[],
): NativeMessage[] {
  if (capabilities.input.includes('image')) return messages;
  return messages.map((message) => {
    if (message.role === 'assistant' || !message.content.some(({ type }) => type === 'image')) return message;
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === 'image' ? { type: 'text' as const, text: '[Image unavailable to this model]' } : part,
      ),
    };
  });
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
    (request.thinkingLevel !== undefined && !isThinkingLevel(request.thinkingLevel)) ||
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

export function validateBoundRequest({ model, capabilities }: ResolvedModel, request: ModelRequestSnapshot) {
  const ids = validateRequestSnapshot(request);
  if (request.model.provider !== model.provider || request.model.id !== model.id)
    throw new Error('Request does not match its selected model');
  if (request.thinkingLevel !== undefined && !capabilities.thinkingLevels.includes(request.thinkingLevel))
    throw new Error('The selected model does not support thinking level: ' + request.thinkingLevel);
  return ids;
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

import type { ModelSelection, ModelSummary, ProviderModel } from './schema.ts';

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
  /** Register metadata and adapter together for the caller's activation; early removal cancels selected requests. */
  register(source: ModelSource, adapter: LlmAdapter, priority?: number): () => void;
  /** Contribute transport for the caller's activation, retaining the winning model definition. */
  registerOverride(
    adapter: LlmAdapter & { accepts(model: Readonly<ModelChoice>): boolean },
    priority?: number,
  ): () => void;
}

export function validateNativeMessage(value: unknown) {
  const message = value as NativeMessage;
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
      !toolResultStates.includes(message.state))
  )
    throw new Error('Invalid tool result');
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessModels: ModelCatalogPort;
  }
  interface Events {
    'models/source-changed'(kind: 'catalog' | 'auth'): void | Promise<void>;
    'models/catalog-changed'(): void | Promise<void>;
    'models/auth-changed'(): void | Promise<void>;
  }
}
