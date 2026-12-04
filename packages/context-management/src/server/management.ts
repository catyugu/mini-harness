import { recordModelRequest, recordModelAttempt } from '@mini-harness/runs/model-audit';
import {
  assistantFailed,
  validateRequestSnapshot,
  type LlmPort,
  type LlmRequest,
  type NativeMessage,
} from '@mini-harness/llm/api';
import type { ModelCatalogPort } from '@mini-harness/models/api';
import type { ModelFailure, ModelRetry } from '@mini-harness/agent/api';
import type { RequestPreparation } from '@mini-harness/runs/execution-events';
import { requestModel } from '@mini-harness/agent/model-request';
import { selectModel } from '@mini-harness/models/selection';
import { DomainError } from '@mini-harness/platform/errors';
import {
  modelContext,
  replaceContext,
  type ContextReplacement,
  type SessionContext,
} from '@mini-harness/runs/model-context';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import type { ContextSettings } from '../shared/state.ts';
import { checkpoint, splitPoint } from './compaction.ts';
import { validateSettings } from './config.ts';
import { calibration, estimate, measure, messageTokens, totalTokens, type MeasuredRequest } from './meter.ts';
import { offloadImages, offloadMessage, prune } from './prune.ts';

export const owner = 'context-management';

export function configuration(stored: unknown, defaults: ContextSettings) {
  return { settings: stored == null ? defaults : validateSettings(stored), customized: stored != null };
}

type ProjectMessages = RequestPreparation['projectMessages'];

function pendingInputStart(log: SessionLogPort, projection: SessionContext) {
  const pending = new Set<string>();
  for (const entry of log.branch().reverse()) {
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'assistant' && !assistantFailed(message)) break;
    if (message.role === 'user') pending.add(entry.id);
  }
  const first = projection.contextEntryIds.findIndex((id) => pending.has(id));
  return first === -1 ? projection.contextMessages.length : first;
}

export class ContextManagement {
  constructor(
    private readonly models: ModelCatalogPort,
    private readonly llm: LlmPort,
    private readonly retry: (failure: ModelFailure) => Promise<ModelRetry | undefined>,
  ) {}

  private model(choice: LlmRequest['model']) {
    const capability = this.models.resolve(choice)?.capabilities;
    if (!capability)
      throw new DomainError('invalid_input', 'Model capability or adapter unavailable: ' + choice.id);
    return capability;
  }

  private measure(log: SessionLogPort, request: LlmRequest) {
    return measure(request, this.model(request.model), this.llm, () => calibration(log, request.model));
  }

  private async measureContext(
    log: SessionLogPort,
    request: LlmRequest,
    messages: NativeMessage[],
    projectMessages: ProjectMessages,
  ) {
    return this.measure(log, {
      ...request,
      messages: await projectMessages(messages, request.signal),
      inputMeasurement: undefined,
    });
  }

  private async replace(
    log: SessionLogPort,
    request: LlmRequest,
    projectMessages: ProjectMessages,
    replacements: ContextReplacement[],
  ) {
    if (!replacements.length) return this.measure(log, request);
    replaceContext(log, { replacements }, log.leafId);
    return this.measureContext(log, request, modelContext(log).contextMessages, projectMessages);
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
  ) {
    const counts = request.inputMeasurement;
    const projection = modelContext(log);
    const { contextMessages: messages, contextEntryIds } = projection;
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
    const cut = Math.min(splitPoint(messages, retain), pendingInputStart(log, projection));
    if (!cut) return;
    const kept = messages.slice(cut);
    const retained = Math.ceil(kept.reduce((sum, message) => sum + messageTokens(message), 0) * messageScale);
    // The target is aspirational; the retained suffix must leave room for a smaller
    // checkpoint within the actual model input budget.
    const available = Math.min(counts.budget, totalTokens(counts) - 1) - fixed - retained;
    if (available <= 0) return;
    const desired = target - fixed - retained;
    const checkpointTarget = desired > 0 ? Math.min(desired, available) : available;
    const { model, capabilities: capability } = selectModel(this.models, [
      settings.summaryModel ?? request.model,
    ]);
    let scale: number | undefined;
    const summaryRequest: LlmRequest = {
      model,
      systemPrompt:
        'Prepare a continuation checkpoint. Aim for at most ' +
        checkpointTarget +
        ' tokens of checkpoint text.',
      messages: [],
      thinkingLevel: 'off',
      maxTokens: capability.maxTokens,
      signal: request.signal,
    };
    const summary = await checkpoint(
      summaryRequest,
      capability,
      this.llm,
      messages.slice(0, cut).map((message, index) => offloadMessage(message, contextEntryIds[index])),
      async (outgoing) => {
        validateRequestSnapshot(outgoing);
        const { id: requestId } = recordModelRequest(log, outgoing, 'summary');
        return requestModel(this.llm, outgoing, {
          retry: this.retry,
          attempt(metrics) {
            recordModelAttempt(log, { requestId, runId: taskId, summary: true, ...metrics });
          },
        });
      },
      () => (scale ??= calibration(log, model)),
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
      const next = await this.compact(log, current, projectMessages, settings, taskId);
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
