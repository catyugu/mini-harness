import { isTextImageContent, toolResultStates } from '@mini-harness/llm';
import type { ImagePart } from '@mini-harness/llm';
import type { Context, Fiber } from '@mini-harness/cordis';
import type { ScopeKey } from '@mini-harness/scopes';
import type { Static, TSchema } from 'typebox';
import type { TextPart, ToolCallPart, ToolResultState } from '@mini-harness/llm';

import type { ToolSchema } from '@mini-harness/llm';

export interface ToolUpdate {
  content?: (TextPart | ImagePart)[];
}
export interface ToolResult {
  content: (TextPart | ImagePart)[];
  /** Compact description for consumers that display or retain the result separately. */
  summary?: string;
  state: ToolResultState;
  /** Structured facts supplied by the tool, independent of a renderer. */
  details?: Readonly<Record<string, unknown>>;
  elapsedMs?: number;
}
/** A settled invocation, not a model communication message. */
export interface ToolExecutionFact extends Omit<Readonly<ToolResult>, 'content'> {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly timestamp: number;
  readonly content: readonly (TextPart | ImagePart)[];
}

export function validateToolExecutionFact(value: unknown): asserts value is ToolExecutionFact {
  const fact = value as ToolExecutionFact;
  if (
    !fact ||
    typeof fact.toolCallId !== 'string' ||
    typeof fact.toolName !== 'string' ||
    !Number.isFinite(fact.timestamp) ||
    !toolResultStates.includes(fact.state) ||
    !isTextImageContent(fact.content)
  )
    throw new Error('Invalid tool execution fact');
}

export type ToolAccess = 'normal' | 'always';

export interface ToolDefinition<Arguments = Record<string, any>> extends ToolSchema {
  /** always permits both access modes; normal requires Normal mode. */
  access: ToolAccess;
  /** Tags are interpreted by the tool consumer. */
  tags?: readonly string[];
  label?: string;
  /** Optional consumer-owned presentation or behavior metadata. */
  metadata?: Record<string, unknown>;
  /** Calls are serial unless this returns true for the validated arguments. */
  isConcurrencySafe?(args: Arguments): boolean;
  execute(args: Arguments, context: ToolContext): Promise<ToolResult>;
}

/** A registry-selected definition whose provider owns execution. */
export interface ResolvedTool extends ToolDefinition {
  readonly binding: {
    readonly fiber: Fiber;
    readonly signal: AbortSignal;
    available(): boolean;
    allowed(): boolean;
  };
}

export interface ToolFactory {
  name: string;
  /** The selected scope may differ from the caller's inherited scope. */
  resolve(resourceId: string, caller: Context, scope: ScopeKey | undefined): ToolDefinition;
  visible?(resourceId: string, caller: Context): boolean;
}

export interface ToolSelection {
  /** An omitted scope inherits the caller scope; explicit undefined selects the global scope. */
  scope?: ScopeKey | undefined;
  resourceId?: string;
}

export interface ToolContext {
  callId: string;
  executionId?: string;
  signal: AbortSignal;
  /** Recheck admission after asynchronous preparation, before starting a new side effect. */
  assertAllowed(): void;
  update(update: ToolUpdate): void;
  write(text: string, channel?: string): void;
  report?(message: string): void;
  /** For a serial tool, wait on behalf of the enclosing execution. */
  waitFor?(id: string, cancellation?: AbortSignal): Promise<void>;
}

/** A policy or explicit approval refusal, not an execution failure. */
export class ToolDenied extends Error {}

export interface ToolInvocation {
  signal?: AbortSignal;
  executionId?: string;
  update?(update: ToolUpdate): void;
  write?(text: string, channel?: string): void;
  report?(message: string): void;
  waitFor?(id: string, signal: AbortSignal): Promise<void>;
}

export interface ToolPort {
  /**
   * Register in the caller's tool service and scope. Both the caller and provider activation own its lifetime.
   * The provider Fiber owns execution. Early disposal removes the registration and requests cancellation of accepted calls.
   * Dispose the provider Fiber before releasing resources used by active calls.
   */
  register(tool: ToolDefinition | ToolFactory, fiber?: Fiber): () => void;
  list(selection?: ToolSelection): ResolvedTool[];
}

/** Infer argument types from a JSON schema without binding plugins to a model SDK. */
export function defineTool<Schema extends TSchema>(
  definition: Omit<ToolDefinition<Static<Schema>>, 'parameters'> & { parameters: Schema },
): ToolDefinition<Static<Schema>> {
  return definition;
}

export const toolFailure = (
  call: Pick<ToolCallPart, 'name' | 'id'>,
  reason: string,
  state: Exclude<ToolResultState, 'finished'> = 'error',
): ToolExecutionFact => ({
  toolCallId: call.id,
  toolName: call.name,
  content: [{ type: 'text', text: reason }],
  state,
  timestamp: Date.now(),
});

declare module '@mini-harness/cordis' {
  interface Context {
    harnessToolPolicy: (sessionId: string, tool: Pick<ToolDefinition, 'name' | 'access'>) => boolean;
    harnessTools: ToolPort;
  }
}
