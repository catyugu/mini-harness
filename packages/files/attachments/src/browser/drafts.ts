import type { Context } from '@mini-harness/cordis';
import type { PreviewResource } from '@mini-harness/file-preview';
import { transferQueue } from '@mini-harness/file-upload/client';
import type { AttachmentTarget } from '../drafts.ts';
import { api, authorizedHeaders } from '@mini-harness/transport/client';
import { createNotifier } from '@mini-harness/ui-runtime';
import { attachmentUrl, draftRoute, type DraftFile } from '../shared.ts';

type Phase =
  | { state: 'queued' | 'cancelled' | 'removing' }
  | { state: 'sending'; sent: number }
  | { state: 'ready' }
  | { state: 'failed' | 'removeFailed'; error: unknown };

export type UploadResource = { size: number } & (
  | Extract<PreviewResource, { kind: 'remote' }>
  | (Extract<PreviewResource, { kind: 'memory' }> & { blob: File })
);

interface DraftItem {
  readonly file: UploadResource;
  readonly key: string;
  readonly order: number;
  readonly lifetime: AbortController;
  readonly phase: Phase;
  readonly transfer?: AbortController;
}

interface UploadDraft {
  readonly target: AttachmentTarget;
  items: readonly DraftItem[];
  opening?: Promise<DraftFile[]>;
  reference?: Promise<string>;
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
  const empty: readonly DraftItem[] = [];
  const items = (id: string) => drafts.get(id)?.items ?? empty;
  function changed(id: string, availability = true) {
    changes.notify();
    if (availability) availabilityChanged(id);
  }
  function replace(id: string, draft: UploadDraft, key: string, next?: DraftItem, availability = true) {
    if (drafts.get(id) !== draft) return;
    draft.items = draft.items.flatMap((item) => (item.key === key ? (next ?? []) : item));
    changed(id, availability);
  }
  function open(id: string, draft: UploadDraft) {
    return (draft.opening ??= api(draftRoute(id), {
      method: 'POST',
      body: JSON.stringify(draft.target),
      signal,
    })
      .then((response) => response.json())
      .catch((error) => {
        delete draft.opening;
        throw error;
      }));
  }
  function queued(blob: File, order: number, lifetime = new AbortController()) {
    const key = crypto.randomUUID();
    const file = {
      kind: 'memory' as const,
      key,
      name: blob.name,
      mimeType: blob.type,
      size: blob.size,
      blob,
      signal: lifetime.signal,
    };
    const phase = { state: 'queued' as const };
    return { key, order, file, lifetime, transfer: new AbortController(), phase };
  }
  function start(id: string, draft: UploadDraft, item: ReturnType<typeof queued>) {
    const { transfer: active, ...row } = item;
    const { key, order, file } = row;
    const { blob, name, mimeType, size } = file;
    function finish(phase: Phase) {
      if (!active.signal.aborted) replace(id, draft, key, { ...row, phase });
    }
    void open(id, draft)
      .then(() => {
        if (active.signal.aborted) return;
        const headers = authorizedHeaders({
          'Content-Type': 'application/octet-stream',
          'X-Mini-Harness-Upload': encodeURIComponent(JSON.stringify({ name, mimeType, size, order })),
        });
        transfer(
          { url: '/api' + draftRoute(id, key), headers: [...headers], file: blob },
          active.signal,
          (update) => {
            if (update.type === 'sending' || update.type === 'progress') {
              const phase = { state: 'sending' as const, sent: 'sent' in update ? update.sent : 0 };
              replace(id, draft, key, { ...item, phase }, update.type === 'sending');
            } else
              finish(update.type === 'ready' ? { state: 'ready' } : { state: 'failed', error: update.error });
          },
        );
      })
      .catch((error) => finish({ state: 'failed', error }));
  }

  function add(id: string, target: AttachmentTarget, files: File[]) {
    if (signal.aborted || !files.length) return;
    const draft = drafts.get(id) ?? { target, items: [] };
    drafts.set(id, draft);
    delete draft.reference;
    const order = (draft.items.at(-1)?.order ?? -1) + 1;
    const added = files.map((file, index) => queued(file, order + index));
    draft.items = [...draft.items, ...added];
    for (const item of added) start(id, draft, item);
    changed(id);
  }
  async function transition(draftId: string, key: string, action: 'cancel' | 'remove' | 'retry') {
    if (signal.aborted) return;
    const draft = drafts.get(draftId);
    const item = draft?.items.find((item) => item.key === key);
    if (
      !draft ||
      !item ||
      item.phase.state === 'removing' ||
      (action === 'retry' && item.file.kind !== 'memory')
    )
      return;
    delete draft.reference;
    const state = item.phase.state;
    const skip = state === 'queued' || state === 'cancelled';
    const { transfer, ...row } = item;
    transfer?.abort();
    replace(draftId, draft, key, { ...row, phase: { state: 'removing' } });
    try {
      if (!skip) await api(draftRoute(draftId, key), { method: 'DELETE', signal });
      if (drafts.get(draftId) !== draft) return;
      if (action === 'remove') {
        item.lifetime.abort();
        replace(draftId, draft, key);
      } else if (action === 'cancel') {
        replace(draftId, draft, key, { ...row, phase: { state: 'cancelled' } });
      } else if (item.file.kind === 'memory') {
        const next = queued(item.file.blob, item.order, item.lifetime);
        replace(draftId, draft, key, next);
        start(draftId, draft, next);
      }
    } catch (error) {
      replace(draftId, draft, key, { ...row, phase: { state: 'removeFailed', error } });
    }
  }

  async function hydrate(draftId: string, target: Required<AttachmentTarget>, lifetime: AbortSignal) {
    const draft: UploadDraft = { target, items: [] };
    drafts.set(draftId, draft);
    try {
      const files = await open(draftId, draft);
      lifetime.throwIfAborted();
      draft.items = files.map(({ itemId, file }, order) => ({
        file: { ...file, kind: 'remote', path: attachmentUrl(target.sessionId, file.id) },
        key: itemId,
        order,
        lifetime: new AbortController(),
        phase: { state: 'ready' },
      }));
      changed(draftId);
    } catch (error) {
      close(draftId);
      throw error;
    }
  }

  function close(id: string) {
    const draft = drafts.get(id);
    if (!draft) return;
    drafts.delete(id);
    for (const item of draft.items) {
      item.transfer?.abort();
      item.lifetime.abort();
    }
    changed(id);
    void Promise.allSettled([draft.opening])
      .then(() => api(draftRoute(id), { method: 'DELETE', keepalive: true }))
      .catch((error) => {
        if (!signal.aborted) ctx.logger.warn('Could not discard staged files', error);
      });
  }

  async function reference(id: string) {
    const draft = drafts.get(id);
    if (!draft || (!draft.items.length && draft.target.sourceEntryId === undefined)) return;
    if (draft.items.some(({ phase }) => phase.state !== 'ready'))
      throw Object.assign(new Error(failed.en), failed);
    const pending = (draft.reference ??= api(draftRoute(id), { signal })
      .then(async (response) => ((await response.json()) as { reference: string }).reference)
      .catch((error) => {
        if (draft.reference === pending) delete draft.reference;
        throw error;
      }));
    const reference = await pending;
    if (drafts.get(id) !== draft || draft.reference !== pending)
      throw Object.assign(new Error(failed.en), failed);
    return reference;
  }
  const closeAll = () => {
    for (const [id] of drafts) close(id);
  };
  window.addEventListener('pagehide', closeAll, { signal });
  const refresh = setInterval(() => {
    for (const [id, draft] of drafts) {
      if (!draft.items.some((item) => item.phase.state === 'ready')) continue;
      void api(draftRoute(id), { signal }).catch(() => {});
    }
  }, 300000);
  ctx.effect(() => () => {
    clearInterval(refresh);
    closeAll();
  });
  return {
    items,
    subscribe: changes.subscribe,
    add,
    transition,
    close,
    hydrate,
    reference,
    hasInput: (id: string) => items(id).length !== 0,
    blocked: (id: string) => items(id).some(({ phase }) => phase.state !== 'ready'),
  };
}
