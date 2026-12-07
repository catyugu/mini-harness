import type { Context, Plugin } from 'mini-harness/cordis';
import { toolRecordId } from '@mini-harness/conversation-execution/tool-record';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import type { Answer, QuestionEnd, QuestionRequest } from '../shared/api.ts';
import { questionCall } from '../shared/tool-result.ts';

interface Draft {
  page: number;
  readonly answers: Map<string, Answer>;
}

interface QuestionsData {
  list(sessionId: string): readonly QuestionRequest[];
  forTool(sessionId: string, recordId: string): QuestionRequest | undefined;
  draft(request: QuestionRequest): Draft;
  subscribe(listener: () => void, signal: AbortSignal): void;
  answer(request: QuestionRequest, answers: readonly Answer[]): Promise<void>;
  decline(request: QuestionRequest): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniQuestions: QuestionsData;
  }
}

const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/questions';

export default {
  inject: ['miniProjections', 'miniSelection', 'miniSessions'],
  provide: ['miniQuestions'],
  apply(ctx: Context) {
    const { miniSelection: selection, miniSessions: sessions } = ctx;
    const drafts = new Map<string, { sessionId: string; draft: Draft }>();
    const active = () => selection.activeConversation;
    const tracked = () => new Set([active(), ...Array.from(drafts.values(), ({ sessionId }) => sessionId)]);
    const load = async (ids: Iterable<string | undefined>) =>
      new Map(
        await Promise.all(
          [...ids].flatMap((id) =>
            id && sessions.find(id)
              ? [browserRequest<QuestionRequest[]>(ctx, path(id)).then((requests) => [id, requests] as const)]
              : [],
          ),
        ),
      );
    const store = new RemoteStore(() => load(tracked()), {
      fetch: (ids) => load(ids.filter((id) => tracked().has(id))),
      merge(current, updated, ids) {
        const next = new Map(current);
        for (const id of ids) next.delete(id);
        for (const [id, requests] of updated) next.set(id, requests);
        return next;
      },
    });
    let ready = false;
    const list = (id: string) => (ready ? store.get().get(id) : undefined) ?? [];
    const lifetime = ctx.fiber.signal;
    const refresh = () =>
      void store.refresh().catch((error) => {
        if (!lifetime.aborted) ctx.emit('conversation/feedback', error);
      });

    store.subscribe(() => {
      ready = true;
      const loaded = store.get();
      for (const [requestId, { sessionId }] of drafts) {
        if (
          !sessions.find(sessionId) ||
          loaded.get(sessionId)?.find((request) => request.requestId === requestId)?.end
        )
          drafts.delete(requestId);
      }
    }, lifetime);
    let previous = active();
    selection.subscribe(() => {
      if (previous === active()) return;
      previous = active();
      refresh();
    }, lifetime);
    sessions.subscribe(() => {
      for (const [requestId, { sessionId }] of drafts)
        if (!sessions.find(sessionId)) drafts.delete(requestId);
    }, lifetime);
    ctx.effect(() => ctx.miniProjections.register('questions', store));
    refresh();

    async function decide(
      request: QuestionRequest,
      action: 'answer' | 'decline',
      answers?: readonly Answer[],
    ) {
      const { presentation, requestId } = request;
      const endpoint = path(presentation) + '/' + encodeURIComponent(requestId) + '/' + action;
      await browserRequest<QuestionEnd>(ctx, endpoint, payload('POST', answers ? { answers } : {}));
      drafts.delete(requestId);
      await store.refreshIds([presentation]);
    }

    ctx.provide('miniQuestions', {
      list,
      forTool(id, recordId) {
        return list(id).find((request) => {
          const call = questionCall(request.metadata);
          return (
            call && toolRecordId(call.runId, call.callId) === recordId && request.origin.sessionId === id
          );
        });
      },
      draft({ presentation, requestId }) {
        let state = drafts.get(requestId);
        if (!state) {
          state = { sessionId: presentation, draft: { page: 0, answers: new Map() } };
          drafts.set(requestId, state);
        }
        return state.draft;
      },
      subscribe: store.subscribe,
      answer: (request, answers) => decide(request, 'answer', answers),
      decline: (request) => decide(request, 'decline'),
    });
  },
} satisfies Plugin.Object;
