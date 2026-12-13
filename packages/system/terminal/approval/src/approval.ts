import { randomUUID } from 'node:crypto';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { defineConfig } from '@mini-harness/platform/config';
import { DomainError } from '@mini-harness/platform/errors';
import { ToolDenied } from '@mini-harness/tools';
import type {} from '@mini-harness/conversation';
import type { PluginRecord } from '@mini-harness/sessions';
import {
  ConfigSchema,
  approvalChoices,
  type ApprovalService,
  type ApprovalChoice,
  type ApprovalConfig,
  type ApprovalMode,
  type PendingApproval,
} from './index.ts';

type Decision = ApprovalChoice | 'automatic' | 'expired' | 'cancelled';
const modeNamespace = 'approval/mode';
const grantsNamespace = 'approval/grants';
const modeRecord = (data: ApprovalMode): PluginRecord<ApprovalMode> => ({
  type: 'plugin-record',
  namespace: modeNamespace,
  key: 'mode',
  category: 'state',
  data,
});

function setup(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const config = () => ctx.fiber.effectiveConfig as ApprovalConfig;
  ctx.on('internal/update', () => {});
  ctx.on('session/initialize', (session, records, options) => {
    const requested = options.has('approval-mode');
    const mode = options.get('approval-mode');
    options.delete('approval-mode');
    if (requested) {
      if (mode !== 'standard' && mode !== 'automatic')
        throw new DomainError('invalid_input', 'Choose Standard or Automatic approval');
      records.push(modeRecord(mode));
      return;
    }
    // A child conversation follows the approval mode of the run that created it.
    if (session.ownerId) return;
    if (config().defaultMode === 'automatic') records.push(modeRecord('automatic'));
  });
  const pending = new Map<
    string,
    {
      key: string;
      info: Omit<PendingApproval, 'remainingMs'>;
      deadline: number;
      settle(decision: Decision): void;
    }
  >();
  const ownMode = (id: string): ApprovalMode | undefined =>
    sessions.pluginRecords<ApprovalMode>(id, modeNamespace, { key: 'mode' })[0]?.data;
  const getMode = (id: string): ApprovalMode => {
    const own = ownMode(id);
    if (own) return own;
    for (const ancestor of sessions.ancestors(id)) {
      const inherited = ownMode(ancestor.id);
      if (inherited) return inherited;
    }
    return 'standard';
  };
  const grants = (id: string): readonly string[] =>
    sessions.pluginRecords<string[]>(id, grantsNamespace, { key: 'grants' })[0]?.data ?? [];
  const save = (id: string, data: readonly string[]) =>
    sessions
      .log(id)
      .append({ type: 'plugin-record', namespace: grantsNamespace, key: 'grants', category: 'state', data });

  function changed(id: string) {
    ctx.emit('conversation/input-restriction-changed', id);
    ctx.emit('conversation/waiting-for-user-changed', id);
    ctx.emit('approval/changed', id);
  }
  function settleSession(id: string, decision: Decision) {
    if (!hasPending(id)) return;
    for (const entry of pending.values()) if (entry.info.sessionId === id) entry.settle(decision);
    changed(id);
  }
  const hasPending = (id: string) => [...pending.values()].some(({ info }) => info.sessionId === id);
  ctx.on('conversation/waiting-for-user', (id) => hasPending(id) || undefined);
  ctx.on('conversation/input-restriction', (id) =>
    hasPending(id)
      ? 'A tool approval is pending. Resolve it or stop the response before sending input.'
      : undefined,
  );
  ctx.on('session/log-fault', (id) => settleSession(id, 'cancelled'));
  ctx.effect(() =>
    sessions.registerResources({
      drain(ids) {
        for (const id of ids) settleSession(id, 'cancelled');
      },
    }),
  );

  const service: ApprovalService = {
    getMode,
    setMode(id, mode) {
      sessions.assertAvailable(id);
      if (getMode(id) === mode) return;
      sessions.log(id).append(modeRecord(mode));
      if (mode === 'automatic') settleSession(id, 'automatic');
      void ctx.parallel('approval/mode-changed', id, mode).catch((error) => ctx.logger.error(error));
    },
    async request(sessionId, request, { signal: requestSignal, assertAllowed }, execute) {
      const signal = AbortSignal.any([requestSignal, ctx.fiber.signal]);
      function validate() {
        signal.throwIfAborted();
        assertAllowed();
        sessions.assertAvailable(sessionId);
        if (sessions.logError(sessionId))
          throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.');
      }
      validate();
      if (getMode(sessionId) === 'automatic') return execute('automatic');
      if (grants(sessionId).includes(request.key)) return execute('explicit');

      return new Promise((resolve, reject) => {
        const { key, title, source, message } = request;
        const timeout = config().timeoutMs;
        const deadline = Date.now() + timeout;
        const info: Omit<PendingApproval, 'remainingMs'> = {
          id: randomUUID(),
          sessionId,
          title,
          source,
          message,
        };
        function settle(decision: Decision) {
          pending.delete(info.id);
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          try {
            if (decision === 'cancelled') throw new DOMException('Operation cancelled', 'AbortError');
            if (decision === 'expired' || Date.now() >= deadline)
              throw new ToolDenied(
                'User approval expired. The operation was not executed. Do not immediately retry it; consider an alternative or inform the user.',
              );
            if (decision === 'deny')
              throw new ToolDenied(
                'Execution denied by user. The operation was not executed. Do not retry or circumvent it; consider an alternative approach.',
              );
            validate();
            if (decision === 'session') save(sessionId, [...grants(sessionId), key]);
            try {
              resolve(execute(decision === 'automatic' ? 'automatic' : 'explicit'));
            } finally {
              if (decision === 'session') {
                for (const entry of pending.values()) {
                  if (entry.info.sessionId === sessionId && entry.key === key) entry.settle('once');
                }
              }
            }
          } catch (error) {
            reject(error);
          }
        }
        function finish(decision: Decision) {
          settle(decision);
          changed(sessionId);
        }
        const abort = () => finish('cancelled');
        const timer = setTimeout(() => finish('expired'), timeout);
        timer.unref();
        signal.addEventListener('abort', abort, { once: true });
        pending.set(info.id, { key, info, deadline, settle });
        changed(sessionId);
      });
    },
    list: () =>
      [...pending.values()].map(({ info, deadline }) => ({
        ...info,
        remainingMs: Math.max(0, deadline - Date.now()),
      })),
    decide(id, requested) {
      const entry = pending.get(id);
      if (!entry) throw new DomainError('conflict', 'Approval is no longer pending');
      const choice = approvalChoices.find((choice) => choice === requested);
      if (!choice) throw new DomainError('invalid_input', 'This approval does not allow that choice');
      if (Date.now() >= entry.deadline) {
        entry.settle('expired');
        changed(entry.info.sessionId);
        throw new DomainError('conflict', 'Approval is no longer pending');
      }
      sessions.assertAvailable(entry.info.sessionId);
      sessions.log(entry.info.sessionId).append({
        type: 'plugin-record',
        namespace: 'approval/decision',
        data: { approval: entry.info, deadline: entry.deadline, choice },
      });
      entry.settle(choice);
      changed(entry.info.sessionId);
    },
  };
  ctx.provide('harnessApprovals', service);
}

export default {
  Config: defineConfig(ConfigSchema),
  inject: ['harnessSessions'],
  provide: ['harnessApprovals'],
  apply: setup,
} satisfies Plugin.Object;

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-approval/browser-manifest',
    entry: '@catyugu/mini-harness/client-approval/frontend/web/approval',
  },
};
