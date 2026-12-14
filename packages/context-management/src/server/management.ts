import { randomUUID } from 'node:crypto';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';
import { transcriptMessage } from '@mini-harness/conversation/transcript';
import { recordModelRequests } from '@mini-harness/conversation/model-requests';
import {
  assistantFailed,
  validateRequestSnapshot,
  type ModelBinding,
  type LlmRequest,
  type NativeMessage,
} from '@mini-harness/llm';
import type { ModelCatalogPort } from '@mini-harness/llm';
import type { RequestPreparation } from '@mini-harness/conversation';
import { requestModel, type ModelFailure } from '@mini-harness/llm/request';
import { DomainError } from '@mini-harness/platform/errors';
import {
  modelContext,
  modelMessages,
  replaceContext,
  type ContextReplacement,
  type SessionContext,
} from '@mini-harness/conversation/model-context';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import { defineProjection } from '@mini-harness/sessions/projection';
import type { ContextSettings } from '../shared/state.ts';
import {
  checkpoint,
  checkpointMessage,
  checkpointOutputLimit,
  nextExchange,
  splitPoint,
} from './compaction.ts';
import { validateSettings } from './config.ts';
import { calibration, estimate, measure, totalTokens, type MeasuredRequest } from './meter.ts';
import { offloadImages, offloadMessage, prune } from './prune.ts';

const owner = 'context-management';
const compacting = { en: 'Compacting context…', zh: '正在压缩上下文…' };

export async function withCompaction<T>(records: RecordPublisher, work: (recordId: string) => Promise<T>) {
  const id = randomUUID();
  records.set({
    type: 'record',
    id,
    plugin: owner,
    instanceId: owner,
    kind: 'compacting',
    title: compacting.en,
    activity: compacting,
    content: Date.now(),
  });
  try {
    return await work(id);
  } finally {
    records.remove(id);
  }
}

export function configuration(stored: unknown, defaults: ContextSettings) {
  return { settings: stored == null ? defaults : validateSettings(stored), customized: stored != null };
}

type ProjectMessages = RequestPreparation['projectMessages'];

const pendingInputs = defineProjection({
  source: 'branch',
  initial: () => new Set<string>(),
  apply(pending, entry) {
    const message = transcriptMessage(entry)?.message;
    if (message?.role === 'assistant' && !assistantFailed(message)) pending.clear();
    if (message?.role === 'user') pending.add(entry.id);
  },
  view: (pending) => new Set(pending),
});

function pendingInputStart(log: SessionLogPort, projection: SessionContext) {
  const pending = pendingInputs(log);
  const first = projection.entries.findIndex(({ entryId }) => pending.has(entryId));
  return first === -1 ? projection.entries.length : first;
}

export class ContextManagement {
  constructor(
    private readonly models: ModelCatalogPort,
    private readonly binding: ModelBinding,
    private readonly retry: (failure: ModelFailure) => Promise<number | undefined>,
    private readonly auditRequest?: Parameters<typeof recordModelRequests>[2],
  ) {}

  private measure(log: SessionLogPort, request: LlmRequest) {
    return measure(request, this.binding, () => calibration(log, request.model));
  }

  private async measureContext(
    log: SessionLogPort,
    request: LlmRequest,
    messages: NativeMessage[],
    projectMessages: ProjectMessages,
  ) {
    const { inputMeasurement: _, ...settings } = request;
    return this.measure(log, { ...settings, messages: await projectMessages(messages, request.signal) });
  }

  private async replace(
    log: SessionLogPort,
    request: LlmRequest,
    projectMessages: ProjectMessages,
    replacements: ContextReplacement[],
  ) {
    if (!replacements.length) return this.measure(log, request);
    replaceContext(log, { replacements }, log.leafId);
    return this.measureContext(log, request, modelMessages(log), projectMessages);
  }

  prune(log: SessionLogPort, request: LlmRequest, projectMessages: ProjectMessages) {
    return this.replace(log, request, projectMessages, prune(modelContext(log)));
  }

  async compact(
    log: SessionLogPort,
    request: MeasuredRequest,
    projectMessages: ProjectMessages,
    settings: ContextSettings,
    taskId: string,
    recordId: string,
  ) {
    const counts = request.inputMeasurement;
    const projection = modelContext(log);
    const messages = projection.entries.map(({ message }) => message);
    const fixed = counts.system + counts.tools;
    const target = Math.min(
      Math.floor(counts.budget * settings.targetRatio),
      fixed + Math.floor(counts.messages * settings.targetRatio),
    );
    const rawMessages = estimate(request).messages;
    const messageScale = rawMessages && counts.messages ? counts.messages / rawMessages : 1;
    const retain = Math.ceil(
      (Math.min(counts.budget, counts.messages) * settings.retainRatio) / messageScale,
    );
    const binding = settings.summaryModel ? this.models.resolve(settings.summaryModel) : this.binding;
    if (!binding) throw new DomainError('invalid_input', 'Summary model is unavailable');
    const { model, capabilities } = binding;
    const protectedStart = pendingInputStart(log, projection);
    let cut = Math.min(splitPoint(messages, retain), protectedStart);
    if (!cut) return;
    let scale: number | undefined;
    const summaryCalibration = () => (scale ??= calibration(log, model));
    const summaryRequest: LlmRequest = {
      model,
      systemPrompt:
        'Prepare a continuation checkpoint. Aim for at most ' +
        capabilities.maxTokens +
        ' tokens of checkpoint text.',
      messages: [],
      thinkingLevel: 'off',
      signal: request.signal,
    };
    const summaryLimit = await checkpointOutputLimit(summaryRequest, binding, summaryCalibration);
    const limit = Math.min(counts.budget, totalTokens(counts) - 1);
    let kept: NativeMessage[];
    let retained: number;
    let outputLimit: number;
    // Measure the complete projection, including checkpoint framing and plugin contributions.
    // Drop whole exchanges only while the preferred retention leaves insufficient summary space.
    for (;;) {
      kept = messages.slice(cut);
      const suffix = await this.measureContext(
        log,
        request,
        [checkpointMessage(''), ...kept],
        projectMessages,
      );
      retained = totalTokens(suffix.inputMeasurement);
      outputLimit = Math.min(summaryLimit, Math.floor((limit - retained) / messageScale));
      if (outputLimit >= summaryLimit || cut === protectedStart) break;
      cut = Math.min(nextExchange(messages, cut), protectedStart);
    }
    if (outputLimit <= 0) return;
    const checkpointTarget = Math.min(
      outputLimit,
      Math.max(1, Math.floor((target - retained) / messageScale)),
    );
    summaryRequest.systemPrompt =
      'Prepare a continuation checkpoint. Aim for at most ' +
      checkpointTarget +
      ' tokens of checkpoint text.';
    summaryRequest.maxTokens = outputLimit;
    const onRequest = recordModelRequests(log, { purpose: 'summary', taskId }, this.auditRequest);
    const summary = await checkpoint(
      summaryRequest,
      binding,
      projection.entries.slice(0, cut).map(({ message, entryId }) => offloadMessage(message, entryId)),
      (outgoing) => requestModel(binding, outgoing, { retry: this.retry, onRequest }),
      summaryCalibration,
    );
    const next = await this.measureContext(log, request, [summary, ...kept], projectMessages);
    validateRequestSnapshot(next);
    request.signal.throwIfAborted();
    if (totalTokens(next.inputMeasurement) >= totalTokens(counts)) return;
    if (totalTokens(next.inputMeasurement) > next.inputMeasurement.budget)
      throw new DomainError(
        'unavailable',
        'Checkpoint must reduce the request and fit the model input budget',
      );
    replaceContext(
      log,
      {
        replacements: [{ start: 0, deleteCount: cut, insert: [summary] }],
        measurement: { ...next.inputMeasurement, model: next.model },
      },
      projection.leafId,
      [
        {
          owner: { pluginId: owner, instanceId: owner },
          id: recordId,
          kind: 'checkpoint',
          title: 'Context compacted',
          source: ['data', 'replacements', 0, 'insert', 0, 'content', 0, 'text'],
        },
      ],
    );
    return next;
  }

  async prepare(
    log: SessionLogPort,
    request: LlmRequest,
    projectMessages: ProjectMessages,
    settings: ContextSettings,
    taskId: string,
    reason: 'normal' | 'context-overflow' | 'image-limit',
    records: RecordPublisher,
  ) {
    const replacements = prune(modelContext(log));
    let changed = replacements.length > 0;
    let current = await this.replace(log, request, projectMessages, replacements);
    const pressure = () =>
      totalTokens(current.inputMeasurement) >= current.inputMeasurement.budget * settings.triggerRatio;
    if (pressure() || reason !== 'normal') {
      const projection = modelContext(log);
      const images = offloadImages(projection, pendingInputStart(log, projection));
      if (images.length) {
        changed = true;
        current = await this.replace(log, current, projectMessages, images);
      }
      if (reason === 'image-limit' && !images.length)
        throw new DomainError(
          'unavailable',
          'No historical images can be offloaded without changing pending user input',
        );
    }
    const overflow = reason === 'context-overflow';
    if (settings.autoCompact && (overflow || pressure())) {
      const next = await withCompaction(records, (id) =>
        this.compact(log, current, projectMessages, settings, taskId, id),
      );
      if (next) return next;
    }
    if (totalTokens(current.inputMeasurement) > current.inputMeasurement.budget)
      throw new DomainError('unavailable', 'The prepared request exceeds its input budget');
    if (
      overflow &&
      (!changed ||
        totalTokens(current.inputMeasurement) >=
          totalTokens((await this.measure(log, request)).inputMeasurement))
    )
      throw new DomainError(
        'unavailable',
        settings.autoCompact
          ? 'No further context reduction is possible'
          : 'Automatic compaction is off and no further deterministic reduction is possible',
      );
    return current;
  }
}
