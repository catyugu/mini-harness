import { requestClient, type RouteRequest } from '@mini-harness/transport';
import { sha256 } from '@mini-harness/content-digest';
import type { InputTarget } from '@mini-harness/conversation-submission';
import type { InputPart } from '@mini-harness/input/shared';
import { DomainError } from '@mini-harness/operation-error';
import { contributeFrontend } from '@mini-harness/frontend-contribution';
import type { Context, Plugin } from '@mini-harness/cordis';
import { conversationEndpoints, executionEndpoints as endpoints } from './shared.ts';
import { searchSessions } from './search.ts';
export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessConversation', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;
function setupRoutes(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/client-sessions/frontend/browser');
  const {
    harnessRoutes: routes,
    harnessChanges: changes,
    harnessSessions: sessions,
    harnessConversation: execution,
  } = ctx;
  // Resolve a contribution only after the durable message key is known to be new.
  function submit<
    T extends {
      references?: Record<string, string>;
      target?: unknown;
      expectedLeafId?: string | null;
      messageId?: string;
    },
    R,
  >(
    request: RouteRequest,
    input: T,
    context: Omit<InputTarget, 'client' | 'messageId'>,
    accept: (
      data: Omit<T, 'references'> & { fingerprint: string; compose: (messageId: string) => InputPart[] },
    ) => R,
  ) {
    const { references, ...fields } = input;
    const parts = Object.entries(references ?? {});
    const client = parts.length ? requestClient(request.request.headers) : undefined;
    const { target: _, expectedLeafId: __, messageId: ___, ...content } = input;
    const fingerprint = sha256(
      Buffer.from(
        JSON.stringify({ client, ...content }, (_, value: unknown) =>
          value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : Number(a > b))))
            : value,
        ),
      ),
    );
    const compose = (messageId: string) => {
      if (client === undefined) return [];
      request.signal.throwIfAborted();
      const target = { ...context, messageId, client };
      return parts.map(([key, reference]) => {
        const part = ctx.bail('conversation/compose', key, reference, target);
        if (!part || part.key !== key)
          throw new DomainError('invalid_input', 'Message content provider unavailable');
        return part;
      });
    };
    return accept({ ...fields, fingerprint, compose });
  }
  function target(sessionId: string) {
    return { sessionId, workspaceId: sessions.assertAvailable(sessionId).workspaceId };
  }
  changes.register('sessions');
  ctx.on('conversation/waiting-for-user-changed', (id) => changes.invalidate('sessions', id));
  ctx.on('session/changed', ({ id }) => changes.invalidate('sessions', id));
  ctx.on('conversation/execution-changed', (id) => changes.invalidate('sessions', id));
  routes.register(conversationEndpoints.search, ({ q }, { signal }) =>
    searchSessions(sessions, q.trim(), signal),
  );
  routes.register(conversationEndpoints.summaries, ({ id }) => {
    const records = id?.length ? [...new Set(id)].flatMap((key) => sessions.get(key) ?? []) : sessions.list();
    return records.map(({ id }) => execution.summary(id));
  });
  routes.register(conversationEndpoints.create, (input, request) =>
    submit(request, input, { workspaceId: input.workspaceId ?? null }, (data) => execution.create(data)),
  );
  routes.register(conversationEndpoints.snapshot, ({ id }) => execution.snapshot(id));
  routes.register(conversationEndpoints.history, ({ id, leafId }) => execution.history(id, leafId || null));
  routes.register(conversationEndpoints.events, ({ id, epoch, after = 0 }, { stream, response }) => {
    const detach = execution.watch(id, after, epoch, (event) => stream.send(event), stream.end);
    response.once('close', detach);
    stream.start();
    return stream.closed;
  });
  function branches(id: string) {
    sessions.assertAvailable(id);
    return sessions.inspectLog(id, (log) => ({ leafId: log.leafId, heads: log.heads() }));
  }
  routes.register(endpoints.branches, ({ id }) => branches(id));
  routes.register(endpoints.selectBranch, ({ id, ...input }) => {
    execution.selectBranch(id, input);
    return branches(id);
  });
  routes.register(endpoints.fork, ({ id, sourceEntryId, ...input }) =>
    sessions.fork({ sessionId: id, entryId: sourceEntryId }, input),
  );
  routes.register(endpoints.revise, ({ id, ...input }, request) =>
    submit(request, input, { ...target(id), sourceEntryId: input.sourceEntryId }, (data) => ({
      messageId: execution.revise(id, data),
    })),
  );
  routes.register(endpoints.discardQueue, ({ id }, { signal }) =>
    execution.cancelQueue(id, undefined, signal),
  );
  routes.register(endpoints.discardInput, ({ id, item }, { signal }) =>
    execution.cancelQueue(id, item, signal),
  );
  routes.register(endpoints.cancel, ({ id, taskId }) => {
    const cancelled = execution.stop(id, taskId);
    if (!cancelled) sessions.assertAvailable(id);
    return { cancelled };
  });
  routes.register(endpoints.retry, ({ id, run, expectedLeafId, ...options }) => {
    execution.retry(id, run, expectedLeafId, {
      ...options,
      message: 'Continue.',
      origin: { source: 'user' },
    });
    return { ok: true as const };
  });
  routes.register(endpoints.submit, ({ id, ...input }, request) =>
    submit(request, input, target(id), (data) => ({
      messageId: execution.send(id, { ...data, origin: { source: 'user' } }),
    })),
  );
}
