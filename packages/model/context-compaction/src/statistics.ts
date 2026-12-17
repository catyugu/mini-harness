import { modelRecord } from '@mini-harness/model-request-history';
import { contextSplice } from '@mini-harness/model-context';
import { toolExecution } from '@mini-harness/tool-journal';
import { transcriptMessage } from '@mini-harness/session-transcript';
import type { ModelAttemptMetrics, NativeUsage } from '@mini-harness/llm';
import type { SessionEntry, SessionLogReader } from '@mini-harness/session-log';
import { defineProjection } from '@mini-harness/session-projection';
import type { ContextState, TokenTotals } from '@mini-harness/context-management/shared';

type Observation = { id: string; parentId: string | null } & (
  | { type: 'model-request' | 'context-replace'; occupancy?: NonNullable<ContextState['occupancy']> }
  | ({ type: 'model-attempt'; taskId: string; step?: number } & ModelAttemptMetrics)
  | { type: 'user' }
  | { type: 'assistant'; runId: string }
  | { type: 'tool'; elapsedMs: number }
);

function addUsage(total: TokenTotals | undefined, usage: TokenTotals): TokenTotals;
function addUsage(total: TokenTotals | undefined, usage: TokenTotals | undefined): TokenTotals | undefined;
function addUsage(total: TokenTotals | undefined, usage: TokenTotals | undefined): TokenTotals | undefined {
  if (!usage) return total;
  return {
    input: (total?.input ?? 0) + usage.input,
    cacheRead: (total?.cacheRead ?? 0) + usage.cacheRead,
    ...(total?.cacheWrite !== undefined || usage.cacheWrite !== undefined
      ? { cacheWrite: (total?.cacheWrite ?? 0) + (usage.cacheWrite ?? 0) }
      : {}),
    output: (total?.output ?? 0) + usage.output,
  };
}

function knownUsage(usage: NativeUsage | undefined): TokenTotals | undefined {
  if (!usage || !(usage.totalTokens || usage.input || usage.cacheRead || usage.cacheWrite || usage.output))
    return;
  const { input, cacheRead, cacheWrite, output } = usage;
  return { input, cacheRead, ...(cacheWrite || usage.cacheWriteSupported ? { cacheWrite } : {}), output };
}

function occupancy(
  counts: import('@mini-harness/llm').InputMeasurement,
  model: NonNullable<ContextState['occupancy']>['model'],
): NonNullable<ContextState['occupancy']> {
  const { uncalibratedTokens: _uncalibratedTokens, ...measured } = counts;
  return { ...measured, model, total: measured.system + measured.tools + measured.messages };
}

function observe(log: SessionLogReader, entry: SessionEntry): Observation | undefined {
  const { id, parentId } = entry;
  const record = modelRecord(entry);
  if (record?.type === 'model-attempt') {
    const request = modelRecord(log.entry(record.requestId));
    if (request?.type !== 'model-request') throw new Error('Missing request for recorded model attempt');
    return {
      ...record,
      parentId: request.parentId,
      taskId: request.taskId,
      ...(request.purpose === 'step' ? { step: request.step } : {}),
    };
  }
  if (record?.type === 'model-request' && record.purpose === 'step') {
    const { inputMeasurement, model } = record.request;
    return {
      id,
      parentId,
      type: record.type,
      ...(inputMeasurement ? { occupancy: occupancy(inputMeasurement, model) } : {}),
    };
  }
  const splice = contextSplice(entry);
  if (splice?.measurement)
    return {
      id,
      parentId,
      type: 'context-replace',
      occupancy: occupancy(splice.measurement, splice.measurement.model),
    };
  const actual = toolExecution(entry);
  if (actual) {
    const { elapsedMs } = actual.fact;
    return elapsedMs === undefined ? undefined : { id, parentId, type: 'tool', elapsedMs };
  }
  const transcript = transcriptMessage(entry);
  if (!transcript) return;
  const { message, runId } = transcript;
  switch (message.role) {
    case 'user':
      return { id, parentId, type: 'user' };
    case 'assistant':
      return { id, parentId, type: 'assistant', runId };
  }
}

class BranchStatistics {
  private readonly totals: Omit<ContextState, 'settings' | 'customized'> = {
    turns: 0,
    steps: 0,
    assistantUsage: Object.create(null),
  };
  private latency = 0;
  private latencySamples = 0;
  private generationMs = 0;
  private generationTokens = 0;
  private lastStep?: string;

  private assistant?: { id: string; runId: string };
  private pending?: { runId: string; usage?: TokenTotals };

  append(entry: Observation) {
    const stats = this.totals;
    switch (entry.type) {
      case 'model-request':
      case 'context-replace':
        if (entry.occupancy) stats.occupancy = entry.occupancy;
        else delete stats.occupancy;
        break;
      case 'model-attempt': {
        if (entry.step !== undefined) {
          const key = entry.taskId + ':' + entry.step;
          if (key !== this.lastStep) stats.steps++;
          this.lastStep = key;
        }
        stats.modelMs = (stats.modelMs ?? 0) + entry.elapsedMs;
        const usage = knownUsage(entry.usage);
        if (this.pending?.runId !== entry.taskId) this.pending = { runId: entry.taskId };
        if (usage) {
          stats.usage = addUsage(stats.usage, usage);
          this.pending.usage = addUsage(this.pending.usage, usage);
        }
        if (entry.firstTokenMs !== undefined) {
          this.latency += entry.firstTokenMs;
          this.latencySamples++;
          const generation = entry.elapsedMs - entry.firstTokenMs;
          if (usage?.output && generation > 0) {
            this.generationMs += generation;
            this.generationTokens += usage.output;
          }
        }
        break;
      }
      case 'tool':
        stats.toolMs = (stats.toolMs ?? 0) + entry.elapsedMs;
        break;
      case 'user':
        stats.turns++;
        delete this.assistant;
        delete this.pending;
        break;
      case 'assistant': {
        if (this.assistant?.runId !== entry.runId) this.assistant = { id: entry.id, runId: entry.runId };
        if (this.pending?.runId === entry.runId) {
          const usage = addUsage(stats.assistantUsage[this.assistant.id], this.pending.usage);
          if (usage) stats.assistantUsage[this.assistant.id] = usage;
          delete this.pending;
        }
        break;
      }
    }
  }

  read() {
    const stats = {
      ...this.totals,
      assistantUsage: { ...this.totals.assistantUsage },
      ...(this.latencySamples ? { ttftMs: this.latency / this.latencySamples } : {}),
      ...(this.generationMs ? { tokensPerSecond: (this.generationTokens * 1000) / this.generationMs } : {}),
    };
    if (this.assistant && this.pending?.runId === this.assistant.runId) {
      const usage = addUsage(stats.assistantUsage[this.assistant.id], this.pending.usage);
      if (usage) stats.assistantUsage[this.assistant.id] = usage;
    }
    return stats;
  }
}

export const statistics = defineProjection({
  source: 'branch-log',
  initial: () => new BranchStatistics(),
  apply(aggregate, entry, log) {
    const observation = observe(log, entry);
    if (observation) aggregate.append(observation);
  },
  view: (aggregate) => aggregate.read(),
});
