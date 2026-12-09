import type { EventIdentity, TextPart, ToolResultState } from '@mini-harness/llm/message';
import type { ImagePart } from '@mini-harness/llm/vocabulary';

export interface ToolUpdate {
  content?: (TextPart | ImagePart)[];
}
export interface ToolResult {
  content: (TextPart | ImagePart)[];
  /** Compact description for consumers that display or retain the result separately. */
  summary?: string;
  state: ToolResultState;
  /** Compact, explicitly public presentation metadata. */
  displayDetails?: Record<string, unknown>;
  acknowledgedEvents?: readonly EventIdentity[];
  elapsedMs?: number;
}
