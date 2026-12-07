import { transcriptSelection } from '@mini-harness/conversation-execution/model-context';
import type { ConversationExecutionPort } from '@mini-harness/conversation-execution/api';
import type { Sessions } from '@mini-harness/sessions/records';
import type { ModelChoice, ModelSelection } from '@mini-harness/llm/vocabulary';

export interface SubagentPolicy {
  maxDepth: number;
  maxParallel: number;
  model: ModelChoice | null;
}

export function selectChildModel(
  request: { provider?: string; model?: string },
  defaults: ModelChoice | null,
  parent: ModelChoice | undefined,
): ModelSelection {
  const provider = request.provider?.trim();
  const model = request.model?.trim();
  if (provider) return model ? { provider, id: model } : { provider };
  const inherited = defaults ?? parent;
  if (!inherited) throw new Error('Configure a model before delegating');
  return { provider: inherited.provider, id: model || inherited.id };
}

/** Prefer the action over an injected workspace preamble in delegated task titles. */
export function childTitle(task: string) {
  const action = task
    .trim()
    .replace(/^in the workspace at [^,\n]+,\s*/i, '')
    .trim();
  const firstLine = action.split(/\r?\n/).find((line) => line.trim()) ?? action;
  return (firstLine || 'Subagent task').slice(0, 72);
}

export function requireChildDepth(parentDepth: number, maxDepth = 1): void {
  if (parentDepth >= maxDepth) throw new Error('Recursive subagents reached the configured depth limit');
}

export class Delegation {
  constructor(
    private readonly sessions: Sessions,
    private readonly runs: ConversationExecutionPort,
    private readonly settings: () => SubagentPolicy,
  ) {}

  visible(id: string) {
    return this.sessions.ancestors(id).length < this.settings().maxDepth;
  }

  delegate(
    ownerId: string,
    request: { task: string; provider?: string; model?: string },
    signal?: AbortSignal,
    creator?: string,
  ) {
    signal?.throwIfAborted();
    const parent = this.sessions.get(ownerId);
    if (!parent) throw new Error('Parent conversation not found');
    requireChildDepth(this.sessions.ancestors(ownerId).length, this.settings().maxDepth);
    const model = selectChildModel(
      request,
      this.settings().model,
      this.sessions.inspectLog(ownerId, (log) => transcriptSelection(log)?.model),
    );
    const record = this.sessions.create({
      ownerId,
      workspaceId: parent.workspaceId,
      title: childTitle(request.task),
    });
    this.runs.send(record.id, {
      message: request.task,
      model,
      origin: { source: 'agent', senderSessionId: ownerId, taskId: creator, label: 'Agent message' },
      mode: 'queue',
    });
    const run = this.runs.currentRun(record.id);
    if (!run) throw new Error('Child conversation accepted the task but could not start: ' + record.id);
    return { sessionId: record.id, taskId: run.id, state: 'accepted' as const };
  }
}
