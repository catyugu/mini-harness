import type { ImagePart } from './vocabulary.ts';

/** Harness-owned transcript. Provider details stay opaque outside the adapter. */
export interface TextPart {
  readonly type: 'text';
  readonly text: string;
  readonly textSignature?: string;
}
export interface ThinkingPart {
  readonly type: 'thinking';
  readonly thinking: string;
  readonly thinkingSignature?: string;
  readonly redacted?: boolean;
}
export interface ToolCallPart {
  readonly type: 'toolCall';
  readonly id: string;
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly thoughtSignature?: string;
  readonly namespace?: string;
  readonly argumentsError?: string;
}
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

/** Identity of a session event whose outcome is supplied by a tool result. */
export interface EventIdentity {
  readonly namespace: string;
  readonly key: string;
}

export interface NativeToolMessage {
  readonly role: 'toolResult';
  readonly toolCallId: string;
  readonly toolName: string;
  readonly content: readonly (TextPart | ImagePart)[];
  readonly timestamp: number;
  readonly state: ToolResultState;
  /** Compact, explicitly public presentation metadata. */
  readonly displayDetails?: Readonly<Record<string, unknown>>;
  readonly acknowledgedEvents?: readonly EventIdentity[];
  readonly elapsedMs?: number;
}
export type NativeMessage = NativeUserMessage | NativeAssistantMessage | NativeToolMessage;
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
      !toolResultStates.includes(message.state) ||
      (message.acknowledgedEvents !== undefined &&
        (!Array.isArray(message.acknowledgedEvents) ||
          message.acknowledgedEvents.some(
            (event) => !event || typeof event.namespace !== 'string' || typeof event.key !== 'string',
          ))))
  )
    throw new Error('Invalid tool result');
}
