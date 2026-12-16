import type { Context } from '@mini-harness/cordis';
import type { PreviewResource } from '@mini-harness/file-preview';
import type { ComposerDraft } from '@mini-harness/conversation/client';
import { api, authorizedHeaders } from '@mini-harness/transport/client';
import { createNotifier } from '@mini-harness/ui-runtime';
import { contentKey, manifest, storedFiles, type Receipt } from '../index.ts';
import type { TransferRequest, TransferUpdate } from './worker.ts';

type Phase =
  | { state: 'queued' | 'cancelled' | 'removing' }
  | { state: 'sending'; worker: Worker; sent: number }
  | { state: 'ready'; receipt: Receipt }
  | { state: 'failed' | 'removeFailed'; error: unknown };

export type UploadResource = { size: number } & (
  | Extract<PreviewResource, { kind: 'attachment' }>
  | (Extract<PreviewResource, { kind: 'memory' }> & { blob: File })
);

export interface DraftItem {
  readonly file: UploadResource;
  readonly key: string;
  readonly order: number;
  readonly lifetime: AbortController;
  itemId: string;
  phase: Phase;
}

interface DraftTarget {
  workspaceId: string | null;
  sessionId?: string;
  sourceEntryId?: string;
}

interface UploadDraft {
  readonly target: DraftTarget;
  readonly items: Map<string, DraftItem>;
  nextOrder: number;
}

const taskLimit = 3;
const route = (id: string, item?: string) => '/uploads/' + id + (item === undefined ? '' : '/' + item);
const failed = {
  en: 'Retry or remove unfinished uploads before sending.',
  zh: '请重试或移除未完成的上传，再发送消息。',
};

export function createUploads(ctx: Context) {
  const composer = ctx.miniComposer;
  const signal = ctx.fiber.signal;
  const drafts = new Map<string, UploadDraft>();
  const workers = new Set<Worker>();
  const changes = createNotifier(signal);
  let snapshot = new Map<string, readonly DraftItem[]>();
  function publish(draftId: string, availability = true) {
    const draft = drafts.get(draftId);
    snapshot = new Map(snapshot);
    if (draft)
      snapshot.set(
        draftId,
        [...draft.items.values()].map((item) => ({ ...item, phase: { ...item.phase } })),
      );
    else snapshot.delete(draftId);
    changes.notify();
    if (availability && composer.getSnapshot().draftId === draftId) composer.refresh();
  }
  function start(draftId: string, draft: UploadDraft, item: DraftItem, file: File) {
    const { name, type: mimeType, size } = file;
    const metadata = { ...draft.target, name, mimeType, size, order: item.order };
    const headers = authorizedHeaders({
      'Content-Type': 'application/octet-stream',
      'X-Mini-Harness-Upload': encodeURIComponent(JSON.stringify(metadata)),
    });
    const worker = new Worker(import.meta.resolve('@catyugu/mini-harness/file-upload/worker'), {
      type: 'module',
    });
    workers.add(worker);
    const phase: Phase = { state: 'sending', worker, sent: 0 };
    item.phase = phase;
    const complete = (next: Phase) => {
      if (item.phase !== phase) return;
      stop(item);
      item.phase = next;
      publish(draftId);
      schedule();
    };
    worker.onmessage = ({ data }: MessageEvent<TransferUpdate>) => {
      if (item.phase !== phase) return;
      switch (data.type) {
        case 'progress':
          phase.sent = data.sent;
          publish(draftId, false);
          break;
        case 'ready':
          if (data.receipt.itemId === item.itemId) complete({ state: 'ready', receipt: data.receipt });
          else complete({ state: 'failed', error: 'Mismatched upload receipt' });
          break;
        case 'failed':
          complete({ state: 'failed', error: data.error });
      }
    };
    worker.onerror = ({ message }) =>
      complete({ state: 'failed', error: message || 'Could not start the upload worker' });
    worker.postMessage({
      url: '/api' + route(draftId, item.itemId),
      headers: [...headers],
      file,
    } satisfies TransferRequest);
    publish(draftId);
  }
  function stop(item: DraftItem) {
    if (item.phase.state !== 'sending') return;
    const { worker } = item.phase;
    worker.terminate();
    workers.delete(worker);
  }
  function schedule() {
    if (signal.aborted) return;
    for (const [id, draft] of drafts) {
      for (const item of draft.items.values()) {
        if (workers.size === taskLimit) return;
        if (item.phase.state !== 'queued' || item.file.kind !== 'memory') continue;
        try {
          start(id, draft, item, item.file.blob);
        } catch (error) {
          stop(item);
          item.phase = { state: 'failed', error };
          publish(id);
        }
      }
    }
  }
  function target({ workspaceId, sessionId, revision }: ComposerDraft): DraftTarget {
    return {
      workspaceId,
      ...(sessionId ? { sessionId } : {}),
      ...(revision ? { sourceEntryId: revision.sourceEntryId } : {}),
    };
  }

  function add(files: File[]) {
    const current = composer.getSnapshot();
    if (
      current.awaitingAcceptance ||
      signal.aborted ||
      (!current.workspaceId && !current.sessionId) ||
      !files.length
    )
      return;
    const id = current.draftId;
    const draft = drafts.get(id) ?? { target: target(current), items: new Map(), nextOrder: 0 };
    drafts.set(id, draft);
    for (const file of files) {
      const lifetime = new AbortController();
      const key = crypto.randomUUID();
      draft.items.set(key, {
        key,
        itemId: key,
        order: draft.nextOrder++,
        file: {
          kind: 'memory',
          key,
          name: file.name,
          mimeType: file.type,
          size: file.size,
          blob: file,
          signal: lifetime.signal,
        },
        lifetime,
        phase: { state: 'queued' },
      });
    }
    publish(id);
    schedule();
  }
  async function transition(draftId: string, key: string, action: 'cancel' | 'remove' | 'retry') {
    if (composer.getSnapshot().awaitingAcceptance || signal.aborted) return;
    const draft = drafts.get(draftId);
    const item = draft?.items.get(key);
    if (
      !draft ||
      !item ||
      item.phase.state === 'removing' ||
      (action === 'retry' && item.file.kind !== 'memory')
    )
      return;
    const state = item.phase.state;
    const skip = state === 'queued' || state === 'cancelled';
    stop(item);
    item.phase = { state: 'removing' };
    publish(draftId);
    schedule();
    try {
      if (!skip) await api(route(draftId, item.itemId), { method: 'DELETE', signal });
      if (drafts.get(draftId) !== draft) return;
      if (action === 'remove') {
        draft.items.delete(key);
        item.lifetime.abort();
      } else if (action === 'cancel') item.phase = { state: 'cancelled' };
      else {
        item.itemId = crypto.randomUUID();
        item.phase = { state: 'queued' };
      }
    } catch (error) {
      item.phase = { state: 'removeFailed', error };
    }
    publish(draftId);
    schedule();
  }

  async function hydrate(draftId: string, target: Required<DraftTarget>, lifetime: AbortSignal) {
    const draft: UploadDraft = { target, nextOrder: 0, items: new Map() };
    drafts.set(draftId, draft);
    try {
      const response = await api(route(draftId), {
        method: 'POST',
        body: JSON.stringify(target),
        signal: lifetime,
      });
      const receipts: Receipt[] = await response.json();
      lifetime.throwIfAborted();
      for (const receipt of receipts)
        draft.items.set(receipt.itemId, {
          file: { ...receipt.file, kind: 'attachment', sessionId: target.sessionId },
          key: receipt.itemId,
          itemId: receipt.itemId,
          order: draft.nextOrder++,
          lifetime: new AbortController(),
          phase: { state: 'ready', receipt },
        });
      publish(draftId);
    } catch (error) {
      close(draftId, false);
      throw error;
    }
  }
  function close(id: string, accepted: boolean) {
    const draft = drafts.get(id);
    if (!draft) return;
    drafts.delete(id);
    for (const item of draft.items.values()) {
      stop(item);
      item.lifetime.abort();
    }
    publish(id);
    if (!accepted)
      void api(route(id), { method: 'DELETE', keepalive: true }).catch((error) => {
        if (!signal.aborted) ctx.logger.warn('Could not discard staged files', error);
      });
    schedule();
  }

  ctx.on('composer/has-input', (id) => (drafts.get(id)?.items.size ? true : undefined));
  ctx.on('composer/blocked', (id) =>
    [...(drafts.get(id)?.items.values() ?? [])].some((item) => item.phase.state !== 'ready')
      ? true
      : undefined,
  );
  ctx.on('composer/submit', async (id, references) => {
    const draft = drafts.get(id);
    if (!draft || (!draft.items.size && draft.target.sourceEntryId === undefined)) return;
    const receipts = [...draft.items.values()].map(({ phase }) => {
      if (phase.state !== 'ready') throw Object.assign(new Error(failed.en), failed);
      return phase.receipt;
    });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(manifest(receipts)));
    references.set(
      contentKey,
      [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
    );
  });
  ctx.on('composer/edit', async (id, { sessionId, message }, pending, signal) => {
    if (!storedFiles(message.parts).length) return;
    const session = ctx.miniSessions.find(sessionId);
    if (!session) throw new Error('Conversation not found');
    await hydrate(id, { workspaceId: session.workspaceId, sessionId, sourceEntryId: message.id }, signal);
    pending.delete(contentKey);
  });
  ctx.on('composer/closed', close);
  ctx.on('conversation/summary', (parts) => storedFiles(parts)[0]?.name);
  const closeAll = () => {
    for (const [id] of drafts) close(id, false);
  };
  window.addEventListener('pagehide', closeAll, { signal });
  const refresh = setInterval(() => {
    for (const [id, draft] of drafts) {
      if (![...draft.items.values()].some((item) => item.phase.state === 'ready')) continue;
      void api(route(id) + '/keep-alive', { method: 'POST', signal }).catch(() => {});
    }
  }, 300000);
  ctx.effect(() => () => {
    clearInterval(refresh);
    closeAll();
  });
  return {
    source: { getSnapshot: () => snapshot, subscribe: changes.subscribe },
    add,
    transition,
  };
}
