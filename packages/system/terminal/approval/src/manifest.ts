import { randomUUID } from 'node:crypto';
import type { Context, Plugin } from 'mini-harness/cordis';
import { Type } from 'typebox';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { DomainError } from '@mini-harness/platform/errors';
import { ToolDenied } from '@mini-harness/tools/api';
import type {} from '@mini-harness/conversation-execution/api';
import type {} from '@mini-harness/sessions/records';
import type { ApprovalService } from './api.ts';
import {
  approvalChoices,
  approvalTimeout,
  type ApprovalChoice,
  type ApprovalMode,
  type PendingApproval,
} from './shared/approval.ts';

type Decision = ApprovalChoice | 'automatic' | 'expired' | 'cancelled';
const modeNamespace = 'approval/mode';
const grantsNamespace = 'approval/grants';

export const metadata = { publicConfig: ['defaultMode', 'timeoutMs'] };

function setup(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const { defaultMode, timeoutMs } = ctx.fiber.effectiveConfig as {
    defaultMode: ApprovalMode;
    timeoutMs: number;
  };
  const pending = new Map<string, { key: string; info: PendingApproval; settle(decision: Decision): void }>();
  const getMode = (id: string): ApprovalMode =>
    sessions.pluginRecords<ApprovalMode>(id, modeNamespace, { key: 'mode' })[0]?.data ?? 'standard';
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
  ctx.effect(() => {
    const fault = (event: Event) => settleSession((event as CustomEvent<string>).detail, 'cancelled');
    sessions.events.addEventListener('log-fault', fault);
    return () => sessions.events.removeEventListener('log-fault', fault);
  });
  ctx.effect(() =>
    sessions.beforeDelete({
      async quiesce(ids) {
        for (const id of ids) settleSession(id, 'cancelled');
      },
    }),
  );
  ctx.effect(() => () => {
    for (const id of new Set([...pending.values()].map(({ info }) => info.sessionId)))
      settleSession(id, 'cancelled');
  });

  const service: ApprovalService = {
    getMode,
    setMode(id, mode) {
      sessions.assertAvailable(id);
      if (getMode(id) === mode) return;
      sessions.log(id).append({
        type: 'plugin-record',
        namespace: modeNamespace,
        key: 'mode',
        category: 'state',
        data: mode,
      });
      if (mode === 'automatic') settleSession(id, 'automatic');
      ctx.emit('approval/mode-changed', id, mode);
    },
    async request(sessionId, request, { signal, assertAllowed }, execute) {
      function validate() {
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
        const info: PendingApproval = { id: randomUUID(), sessionId, title, source, message };
        function settle(decision: Decision) {
          pending.delete(info.id);
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          try {
            if (decision === 'cancelled') throw new DOMException('Operation cancelled', 'AbortError');
            if (decision === 'deny') throw new ToolDenied('Execution denied by user');
            if (decision === 'expired') throw new ToolDenied('User approval expired');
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
        const timer = setTimeout(() => finish('expired'), timeoutMs);
        timer.unref();
        signal.addEventListener('abort', abort, { once: true });
        pending.set(info.id, { key, info, settle });
        changed(sessionId);
      });
    },
    list: () => [...pending.values()].map(({ info }) => info),
    decide(id, requested) {
      const entry = pending.get(id);
      if (!entry) throw new DomainError('conflict', 'Approval is no longer pending');
      const choice = approvalChoices.find((choice) => choice === requested);
      if (!choice) throw new DomainError('invalid_input', 'This approval does not allow that choice');
      sessions.assertAvailable(entry.info.sessionId);
      sessions.log(entry.info.sessionId).append({
        type: 'plugin-record',
        namespace: 'approval/decision',
        data: { approval: entry.info, choice },
      });
      entry.settle(choice);
      changed(entry.info.sessionId);
    },
  };
  ctx.provide('harnessApprovals', service);
  if (defaultMode === 'automatic')
    ctx.effect(() => {
      const initialize = (event: Event) => {
        const id = (event as CustomEvent<string>).detail;
        if (
          sessions.get(id)?.origin === null &&
          !sessions.pluginRecords<ApprovalMode>(id, modeNamespace, { key: 'mode' }).length
        )
          service.setMode(id, defaultMode);
      };
      sessions.events.addEventListener('membership', initialize);
      return () => sessions.events.removeEventListener('membership', initialize);
    });
}

export default {
  Config: defineConfig(
    Type.Object(
      {
        defaultMode: Type.Union([Type.Literal('standard'), Type.Literal('automatic')], {
          default: 'standard',
        }),
        timeoutMs: Type.Integer(approvalTimeout),
      },
      { additionalProperties: false },
    ),
  ),
  inject: ['harnessSessions'],
  provide: ['harnessApprovals'],
  apply: setup,
} satisfies Plugin.Object;
