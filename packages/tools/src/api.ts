import type { ImagePart } from '@mini-harness/llm/vocabulary';
import type { Context } from 'mini-harness/cordis';
import type { ScopeKey } from '@mini-harness/plugin-api/scopes';
import type { Static, TSchema } from 'typebox';
import type { TextPart, ToolResultState } from '@mini-harness/llm/api';

import type { ToolSchema } from '@mini-harness/llm/vocabulary';

export interface ToolUpdateInput {
  content?: readonly (TextPart | ImagePart)[];
  details?: Readonly<Record<string, unknown>>;
}

export type ToolUpdate = {
  content: readonly (TextPart | ImagePart)[] | undefined;
  details: Readonly<Record<string, unknown>>;
};

export interface ToolResultInput {
  content: readonly (TextPart | ImagePart)[];
  /** Compact description for consumers that display or retain the result separately. */
  summary?: string;
  detailKeys?: readonly string[];
  state: ToolResultState;
  details?: Record<string, unknown>;
  elapsedMs?: number;
}

export type ToolResult = {
  content: readonly (TextPart | ImagePart)[];
  state: ToolResultState;
  summary: string | undefined;
  detailKeys: readonly string[];
  details: Readonly<Record<string, unknown>>;
  elapsedMs: number | undefined;
};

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
  execute(args: Arguments, context: ToolContext): Promise<ToolResultInput>;
}

/** A registry-selected definition whose provider owns execution. */
export interface ResolvedTool extends ToolDefinition {
  readonly binding: {
    provider: Context;
    signal: AbortSignal;
    available(): boolean;
    allowed(): boolean;
  };
}

export interface ToolFactory {
  name: string;
  resolve(resourceId: string, caller: Context): ToolDefinition;
  visible?(resourceId: string): boolean;
}

export interface ToolSelection {
  scope?: ScopeKey;
  resourceId?: string;
}

export interface ToolContext {
  callId: string;
  executionId?: string;
  signal: AbortSignal;
  /** Recheck admission before a new side effect. Return the denial without performing it. */
  denial(): ToolResultInput | undefined;
  update(update: ToolUpdateInput): void;
  write(text: string, channel?: string): void;
  report?(message: string): void;
  /** For a serial tool, wait on behalf of the enclosing execution. */
  waitFor?(id: string): Promise<void>;
}

export function denied(reason: string): ToolResultInput {
  return { state: 'denied', content: [{ type: 'text', text: reason }] };
}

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
  register(tool: ToolDefinition | ToolFactory, provider?: Context): () => void;
  list(selection?: ToolSelection): ResolvedTool[];
}

/** Infer argument types from a JSON schema without binding plugins to a model SDK. */
export function defineTool<Schema extends TSchema>(
  definition: Omit<ToolDefinition<Static<Schema>>, 'parameters'> & { parameters: Schema },
): ToolDefinition<Static<Schema>> {
  return definition;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessToolPolicy: (sessionId: string, tool: Pick<ToolDefinition, 'name' | 'access'>) => boolean;
    harnessTools: ToolPort;
  }
}
