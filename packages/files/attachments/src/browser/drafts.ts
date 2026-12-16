import type { Context } from '@mini-harness/cordis';
import type { PreviewResource } from '@mini-harness/file-preview';
import { transferQueue } from '@mini-harness/file-upload/client';
import type { AttachmentTarget } from '../drafts.ts';
import { api, authorizedHeaders } from '@mini-harness/transport/client';
import { createNotifier } from '@mini-harness/ui-runtime';
import { draftRoute, manifest, type Receipt } from '../shared.ts';

type Phase =
  | { state: 'queued' | 'cancelled' | 'removing' }
  | { state: 'sending'; sent: number }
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
  cancelTransfer?: () => void;
}

interface UploadDraft {
  readonly target: AttachmentTarget;
  readonly items: Map<string, DraftItem>;
  nextOrder: number;
}

const failed = {
  en: 'Retry or remove unfinished uploads before sending.',
  zh: '请重试或移除未完成的上传，再发送消息。',
};

export function createAttachmentDrafts(ctx: Context, availabilityChanged: (draft: string) => void) {
  const signal = ctx.fiber.signal;
  const drafts = new Map<string, UploadDraft>();
  const transfer = transferQueue(signal);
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
    if (availability) availabilityChanged(draftId);
  }
  function start(draftId: string, draft: UploadDraft, item: DraftItem, file: File) {
    const { name, type: mimeType, size } = file;
    const metadata = { ...draft.target, name, mimeType, size, order: item.order };
    const headers = authorizedHeaders({
      'Content-Type': 'application/octet-stream',
      'X-Mini-Harness-Upload': encodeURIComponent(JSON.stringify(metadata)),
    });
    item.cancelTransfer = transfer(
      { url: '/api' + draftRoute(draftId, item.itemId), headers: [...headers], file },
      (update) => {
        switch (update.type) {
          case 'sending':
            item.phase = { state: 'sending', sent: 0 };
            break;
          case 'progress':
            if (item.phase.state !== 'sending') return;
            item.phase.sent = update.sent;
            publish(draftId, false);
            return;
          case 'ready': {
            const result = update.response as Receipt | undefined;
            item.phase =
              result?.itemId === item.itemId && typeof result.receipt === 'string'
                ? { state: 'ready', receipt: result }
                : { state: 'failed', error: 'Mismatched upload receipt' };
            delete item.cancelTransfer;
            break;
          }
          case 'failed':
            item.phase = { state: 'failed', error: update.error };
            delete item.cancelTransfer;
            break;
        }
        publish(draftId);
      },
    );
  }

  function add(id: string, target: AttachmentTarget, files: File[]) {
    if (signal.aborted || !files.length) return;
    const draft = drafts.get(id) ?? { target, items: new Map(), nextOrder: 0 };
    drafts.set(id, draft);
    for (const file of files) {
      const lifetime = new AbortController();
      const key = crypto.randomUUID();
      const item: DraftItem = {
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
      };
      draft.items.set(key, item);
      start(id, draft, item, file);
    }
    publish(id);
  }
  async function transition(draftId: string, key: string, action: 'cancel' | 'remove' | 'retry') {
    if (signal.aborted) return;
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
    item.cancelTransfer?.();
    delete item.cancelTransfer;
    item.phase = { state: 'removing' };
    publish(draftId);
    try {
      if (!skip) await api(draftRoute(draftId, item.itemId), { method: 'DELETE', signal });
      if (drafts.get(draftId) !== draft) return;
      if (action === 'remove') {
        draft.items.delete(key);
        item.lifetime.abort();
      } else if (action === 'cancel') item.phase = { state: 'cancelled' };
      else {
        item.itemId = crypto.randomUUID();
        item.phase = { state: 'queued' };
        if (item.file.kind === 'memory') start(draftId, draft, item, item.file.blob);
      }
    } catch (error) {
      item.phase = { state: 'removeFailed', error };
    }
    publish(draftId);
  }

  async function hydrate(draftId: string, target: Required<AttachmentTarget>, lifetime: AbortSignal) {
    const draft: UploadDraft = { target, nextOrder: 0, items: new Map() };
    drafts.set(draftId, draft);
    try {
      const response = await api(draftRoute(draftId), {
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
      item.cancelTransfer?.();
      item.lifetime.abort();
    }
    publish(id);
    if (!accepted)
      void api(draftRoute(id), { method: 'DELETE', keepalive: true }).catch((error) => {
        if (!signal.aborted) ctx.logger.warn('Could not discard staged files', error);
      });
  }

  async function reference(id: string) {
    const draft = drafts.get(id);
    if (!draft || (!draft.items.size && draft.target.sourceEntryId === undefined)) return;
    const receipts = [...draft.items.values()].map(({ phase }) => {
      if (phase.state !== 'ready') throw Object.assign(new Error(failed.en), failed);
      return phase.receipt;
    });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(manifest(receipts)));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  const closeAll = () => {
    for (const [id] of drafts) close(id, false);
  };
  window.addEventListener('pagehide', closeAll, { signal });
  const refresh = setInterval(() => {
    for (const [id, draft] of drafts) {
      if (![...draft.items.values()].some((item) => item.phase.state === 'ready')) continue;
      void api(draftRoute(id) + '/keep-alive', { method: 'POST', signal }).catch(() => {});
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
    close,
    hydrate,
    reference,
    hasInput: (id: string) => Boolean(drafts.get(id)?.items.size),
    blocked: (id: string) =>
      [...(drafts.get(id)?.items.values() ?? [])].some(({ phase }) => phase.state !== 'ready'),
  };
}
