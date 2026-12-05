import { modelRecord } from '@mini-harness/conversation-execution/model-requests';
import { transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import { contextSplice } from '@mini-harness/conversation-execution/model-context';
import { toolRecord } from '@mini-harness/conversation-execution/tool-journal';
import type { ModelAttemptMetrics, NativeUsage } from '@mini-harness/llm/api';
import type { SessionEntry, SessionLogPort } from '@mini-harness/sessions/log-api';
import type { ContextOccupancy, ContextState, TokenTotals } from '../shared/state.ts';

type Observation = { id: string; parentId: string | null } & (
  | { type: 'model-request' | 'context-replace'; occupancy?: ContextOccupancy }
  | ({ type: 'model-attempt'; taskId: string; step?: number } & ModelAttemptMetrics)
  | { type: 'user' }
  | { type: 'assistant'; runId: string }
  | { type: 'tool'; elapsedMs: number }
);

function addUsage(total: TokenTotals | undefined, usage: TokenTotals | undefined): TokenTotals | undefined {
  if (!usage) return total;
  return {
    input: (total?.input ?? 0) + usage.input,
    cacheRead: (total?.cacheRead ?? 0) + usage.cacheRead,
    cacheWrite:
      total?.cacheWrite !== undefined || usage.cacheWrite !== undefined
        ? (total?.cacheWrite ?? 0) + (usage.cacheWrite ?? 0)
        : undefined,
    output: (total?.output ?? 0) + usage.output,
  };
}

function knownUsage(usage: NativeUsage | undefined): TokenTotals | undefined {
  if (!usage || !(usage.totalTokens || usage.input || usage.cacheRead || usage.cacheWrite || usage.output))
    return;
  const { input, cacheRead, cacheWrite, output } = usage;
  return { input, cacheRead, cacheWrite: cacheWrite || (usage.cacheWriteSupported ? 0 : undefined), output };
}

function occupancy(
  counts: import('@mini-harness/llm/api').InputMeasurement,
  model: ContextOccupancy['model'],
): ContextOccupancy {
  const { uncalibratedTokens: _uncalibratedTokens, ...measured } = counts;
  return { ...measured, model, total: measured.system + measured.tools + measured.messages };
}

function observe(log: StatisticsLog, entry: SessionEntry): Observation | undefined {
  const { id, parentId } = entry;
  const record = modelRecord(entry);
  if (record?.type === 'model-attempt') {
    const request = modelRecord(log.entry(record.requestId));
    if (request?.type !== 'model-request') throw new Error('Missing request for recorded model attempt');
    return {
      ...record,
      parentId: request.parentId,
      taskId: request.taskId,
      step: request.purpose === 'step' ? request.step : undefined,
    };
  }
  if (record?.type === 'model-request' && record.purpose === 'step') {
    const { inputMeasurement, model } = record.request;
    return {
      id,
      parentId,
      type: record.type,
      occupancy: inputMeasurement && occupancy(inputMeasurement, model),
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
  const transcript = transcriptMessage(entry);
  if (!transcript) return;
  const { message, runId } = transcript;
  switch (message.role) {
    case 'user':
      return { id, parentId, type: 'user' };
    case 'assistant':
      return runId ? { id, parentId, type: 'assistant', runId } : undefined;
    case 'toolResult': {
      const elapsedMs = message.elapsedMs;
      if (elapsedMs !== undefined) return { id, parentId, type: 'tool', elapsedMs };
    }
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

  private assistant?: { id: string; runId: string; usage?: TokenTotals };
  private pending?: { runId: string; usage?: TokenTotals };

  append(entry: Observation) {
    const stats = this.totals;
    switch (entry.type) {
      case 'model-request':
      case 'context-replace':
        stats.occupancy = entry.occupancy;
        break;
      case 'model-attempt': {
        if (entry.step !== undefined) {
          const key = entry.taskId + ':' + entry.step;
          if (key !== this.lastStep) stats.steps++;
          this.lastStep = key;
        }
        stats.modelMs = (stats.modelMs ?? 0) + entry.elapsedMs;
        const usage = knownUsage(entry.usage);
        stats.usage = addUsage(stats.usage, usage);
        if (this.pending?.runId !== entry.taskId) this.pending = { runId: entry.taskId };
        this.pending.usage = addUsage(this.pending.usage, usage);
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
        this.assistant = undefined;
        this.pending = undefined;
        break;
      case 'assistant': {
        if (this.assistant?.runId !== entry.runId) this.assistant = { id: entry.id, runId: entry.runId };
        if (this.pending?.runId === entry.runId) {
          const usage = addUsage(this.assistant.usage, this.pending.usage);
          if (usage) this.assistant.usage = stats.assistantUsage[this.assistant.id] = usage;
          this.pending = undefined;
        }
        break;
      }
    }
  }

  read() {
    const stats = {
      ...this.totals,
      assistantUsage: { ...this.totals.assistantUsage },
      ttftMs: this.latencySamples ? this.latency / this.latencySamples : undefined,
      tokensPerSecond: this.generationMs ? (this.generationTokens * 1000) / this.generationMs : undefined,
    };
    if (this.assistant && this.pending?.runId === this.assistant.runId) {
      const usage = addUsage(this.assistant.usage, this.pending.usage);
      if (usage) stats.assistantUsage[this.assistant.id] = usage;
    }
    return stats;
  }
}

type StatisticsLog = Pick<SessionLogPort, 'entries' | 'entry'>;

export class Statistics {
  private cursor = 0;
  private readonly links = new Map<string, { seq: number; parentId: string | null }>();
  private readonly toolDurations = new Map<string, number>();
  private readonly observations: Observation[] = [];
  private aggregate = new BranchStatistics();
  private leaf: string | null = null;

  constructor(private readonly log: StatisticsLog) {}

  read(leaf: string | null) {
    const cursor = this.cursor;
    let start = this.observations.length;
    for (const entry of this.log.entries(cursor)) {
      const { id, seq, parentId } = entry;
      this.links.set(id, { seq, parentId });
      this.cursor = seq;
      const observation = observe(this.log, entry);
      if (observation) this.observations.push(observation);
      const tool = toolRecord(entry);
      if (tool?.type === 'execution' && tool.result.elapsedMs !== undefined)
        this.toolDurations.set(id, tool.result.elapsedMs);
      if (tool?.type === 'accepted') {
        const elapsedMs = this.toolDurations.get(tool.executionId);
        if (elapsedMs !== undefined) this.observations.push({ id, parentId, type: 'tool', elapsedMs });
      }
    }
    const ancestry = new Set<string | null>();
    let ancestor = leaf;
    while (ancestor !== this.leaf && ancestor !== null) {
      const link = this.links.get(ancestor)!;
      if (link.seq <= cursor) break;
      ancestry.add(ancestor);
      ancestor = link.parentId;
    }
    if (ancestor !== this.leaf) {
      // Revisions can select any earlier prefix. Only this case replays previous observations.
      this.aggregate = new BranchStatistics();
      start = 0;
      ancestry.clear();
      for (ancestor = leaf; ancestor !== null; ancestor = this.links.get(ancestor)!.parentId)
        ancestry.add(ancestor);
    }
    ancestry.add(ancestor);
    for (let index = start; index < this.observations.length; index++) {
      const observation = this.observations[index];
      const operational = observation.type === 'model-attempt' || observation.type === 'model-request';
      if (ancestry.has(operational ? observation.parentId : observation.id))
        this.aggregate.append(observation);
    }
    this.leaf = leaf;
    return this.aggregate.read();
  }
}
