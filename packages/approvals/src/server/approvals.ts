import { randomUUID } from 'node:crypto';
import type { ApprovalPrompt } from './api.ts';
import type { Approval, ApprovalChoice, ApprovalGrant } from '../shared/request.ts';
import { DomainError } from '@mini-harness/platform/errors';
import { ApprovalDenied } from './api.ts';
type Decision = ApprovalGrant | 'deny' | 'expired' | 'cancelled';

export class Approvals {
  private pending = new Map<
    string,
    { info: Approval; followFullAccess: boolean; settle: (decision: Decision) => void }
  >();
  private readonly denials = new Map<string, Set<string>>();
  readonly events = new EventTarget();
  private changed(id: string) {
    this.events.dispatchEvent(new CustomEvent('change', { detail: { id } }));
  }
  has(sessionId: string) {
    return [...this.pending.values()].some(({ info }) => info.sessionId === sessionId);
  }
  list() {
    return [...this.pending.values()].map(({ info }) => ({ ...info, choices: [...info.choices] }));
  }
  request(
    sessionId: string,
    runId: string | undefined,
    plugin: string,
    prompt: ApprovalPrompt,
    signal: AbortSignal,
  ): Promise<ApprovalGrant> {
    signal.throwIfAborted();
    const { title, message, choices, context, followFullAccess = false, timeoutMs = 300000 } = prompt;
    if (
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 140 ||
      typeof message !== 'string' ||
      !message.trim() ||
      message.length > 16000 ||
      !Array.isArray(choices) ||
      !choices.includes('deny') ||
      !choices.includes('once') ||
      choices.some((choice) => !['deny', 'once', 'session'].includes(choice)) ||
      new Set(choices).size !== choices.length ||
      !Number.isInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 86400000
    )
      throw new Error('Invalid approval prompt');
    const key = context === undefined ? undefined : JSON.stringify([sessionId, plugin, context, message]);
    if (runId && key && this.denials.get(runId)?.has(key))
      return Promise.reject(new ApprovalDenied('Operation denied by user'));
    return new Promise<ApprovalGrant>((resolve, reject) => {
      const info = {
        id: randomUUID(),
        sessionId,
        runId,
        plugin,
        title,
        message,
        createdAt: new Date().toISOString(),
        choices: [...choices],
      };
      const finish = (decision: Decision) => {
        this.pending.delete(info.id);
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        this.changed(sessionId);
        if (decision === 'once' || decision === 'session' || decision === 'fullAccess') resolve(decision);
        else if (decision === 'deny' || decision === 'expired') {
          if (runId && key) {
            const previous = this.denials.get(runId) ?? new Set();
            previous.add(key);
            this.denials.set(runId, previous);
          }
          reject(
            new ApprovalDenied(decision === 'expired' ? 'User approval expired' : 'Operation denied by user'),
          );
        } else reject(new DOMException('Operation cancelled', 'AbortError'));
      };
      const abort = () => finish('cancelled');
      const timer = setTimeout(() => finish('expired'), timeoutMs);
      timer.unref();
      signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(info.id, { info, followFullAccess, settle: finish });
      this.changed(sessionId);
    });
  }
  decide(id: string, choice: ApprovalChoice) {
    const request = this.pending.get(id);
    if (!request) throw new DomainError('conflict', 'Approval is no longer pending');
    if (!request.info.choices.includes(choice))
      throw new DomainError('invalid_input', 'Decision is not available for this approval');
    request.settle(choice);
  }
  /** An explicit Full access selection releases this conversation's pending approvals. */
  approveSession(sessionId: string) {
    for (const { info, settle, followFullAccess } of [...this.pending.values()])
      if (info.sessionId === sessionId && followFullAccess) settle('fullAccess');
  }
  finishRun(runId: string) {
    this.denials.delete(runId);
  }
  cancelSession(id: string) {
    for (const { info, settle } of this.pending.values()) if (info.sessionId === id) settle('cancelled');
  }
  close() {
    for (const request of this.pending.values()) request.settle('cancelled');
    this.denials.clear();
  }
}
