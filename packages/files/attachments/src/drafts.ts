import { randomUUID } from 'node:crypto';
import { addAbortSignal } from 'node:stream';
import type { StagedFile } from './index.ts';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { isUserRecord, transcriptMessage } from '@mini-harness/conversation';
import type { WorkspacePort } from '@mini-harness/workspaces';
import type { Context, Plugin } from '@mini-harness/cordis';
import type { UploadReceipt } from '@mini-harness/file-upload';
import { uploadClient, uploadReceipt } from '@mini-harness/file-upload/identity';
import { sha256 } from '@mini-harness/platform/content-address';
import { HttpError, type RouteRequest } from '@mini-harness/transport';
import { Check, Type } from '@mini-harness/transport/endpoint';
import {
  draftBase,
  contentKey,
  storedFiles,
  manifest,
  imageMimeType,
  type StoredFile,
  type Receipt,
} from './shared.ts';

const endpoint = `/api${draftBase}/:draft` as const;
const identity = Type.String({ pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' });
const entryId = Type.String({ pattern: '^[a-f0-9]{32}$' });
const targetFields = {
  workspaceId: Type.Union([Type.String({ maxLength: 128 }), Type.Null()]),
  sessionId: Type.Optional(identity),
  sourceEntryId: Type.Optional(entryId),
};
const uploadSchema = Type.Object(
  {
    ...targetFields,
    name: Type.String({ minLength: 1, maxLength: 200, pattern: '^[^\\x00-\\x1f\\x7f/\\\\]+$' }),
    mimeType: Type.String({ maxLength: 200, pattern: '^[^\\x00-\\x1f\\x7f]*$' }),
    size: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
    order: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  },
  { additionalProperties: false },
);
const editSchema = Type.Object(
  { ...targetFields, sessionId: identity, sourceEntryId: entryId },
  { additionalProperties: false },
);
export interface AttachmentTarget {
  workspaceId: string | null;
  sessionId?: string;
  sourceEntryId?: string;
}
interface Ready {
  kind: 'ready';
  proof: UploadReceipt;
  order: number;
  itemId: string;
  file: StoredFile;
  staged?: StagedFile;
}
type UploadItem = { kind: 'receiving'; abort: AbortController; done: Promise<Receipt> } | Ready;
interface Draft {
  target: AttachmentTarget;
  owner: string;
  items: Map<string, UploadItem>;
  phase: { kind: 'open' | 'committing' } | { kind: 'closing'; done: Promise<void> };
  touched: number;
}

function validId(id: string) {
  if (!Check(identity, id)) throw new HttpError('invalid_input', 'Invalid draft or item ID');
  return id;
}
function metadata({ request }: RouteRequest) {
  let value: unknown;
  try {
    value = JSON.parse(decodeURIComponent(String(request.headers['x-mini-harness-upload'])));
  } catch {
    throw new HttpError('invalid_input', 'Invalid file header');
  }
  if (
    request.headers['content-type'] !== 'application/octet-stream' ||
    !Check(uploadSchema, value) ||
    (request.headers['content-length'] !== undefined &&
      Number(request.headers['content-length']) !== value.size)
  )
    throw new HttpError('invalid_input', 'Invalid file metadata');
  return value;
}
function receipt({ itemId, proof, file }: Ready): Receipt {
  return { itemId, receipt: proof.token, file };
}
function sameTarget(a: AttachmentTarget, b: AttachmentTarget) {
  return (
    a.sessionId === b.sessionId && a.workspaceId === b.workspaceId && a.sourceEntryId === b.sourceEntryId
  );
}
function retiredKey(owner: string, draft: string, item?: string) {
  return [owner, draft, item].join(':');
}

function mountDrafts(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/attachments/frontend/browser/input');
  const sessions = ctx.harnessSessions;
  const workspaces: WorkspacePort = ctx.harnessWorkspaces;
  const routes = ctx.harnessRoutes;
  const storage = ctx.harnessAttachments;
  const drafts = new Map<string, Draft>();
  const retired = new Map<string, number>();

  function check({ sessionId, workspaceId, sourceEntryId }: AttachmentTarget) {
    if (sessionId) {
      if (sessions.assertAvailable(sessionId).workspaceId !== workspaceId)
        throw new HttpError('forbidden', 'Wrong conversation workspace');
    } else if (!workspaceId || sourceEntryId) {
      throw new HttpError('invalid_input', 'A workspace is required');
    }
    using _workspace = workspaceId === null ? undefined : workspaces.retain(workspaceId);
  }

  function savedFiles(id: string, entry: string) {
    const record = transcriptMessage(sessions.entry(id, entry));
    if (!isUserRecord(record)) throw new HttpError('invalid_input', 'User message not found');
    return storedFiles(record.presentation);
  }

  function owned(owner: string, id: string) {
    const draft = drafts.get(validId(id));
    if (draft) {
      if (draft.owner !== owner) throw new HttpError('forbidden', 'Draft belongs to another client');
      draft.touched = Date.now();
    }
    return draft;
  }
  function reserve(owner: string, id: string, target: AttachmentTarget) {
    const previous = owned(owner, id);
    if (retired.has(retiredKey(owner, id))) throw new HttpError('conflict', 'Closed draft');
    check(target);
    if (previous) {
      requireOpen(previous);
      if (!sameTarget(previous.target, target)) throw new HttpError('forbidden', 'Draft target changed');
      return previous;
    }
    const draft: Draft = { target, owner, items: new Map(), phase: { kind: 'open' }, touched: Date.now() };
    drafts.set(id, draft);
    return draft;
  }
  function requireOpen(draft: Draft) {
    if (draft.phase.kind !== 'open') throw new HttpError('conflict', 'Draft is busy or closed');
  }
  async function remove(draft: Draft, itemId: string) {
    const item = draft.items.get(itemId);
    if (!item) return;
    if (item.kind === 'receiving') {
      item.abort.abort();
      await Promise.allSettled([item.done]);
      return;
    }
    item.staged?.[Symbol.dispose]();
    draft.items.delete(itemId);
  }
  function discard(id: string, draft: Draft) {
    if (draft.phase.kind === 'closing') return draft.phase.done;
    retired.set(retiredKey(draft.owner, id), Date.now());
    const done = Promise.allSettled([...draft.items.keys()].map((item) => remove(draft, item))).then(
      (results) => {
        const failures = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
        if (failures.length) {
          draft.phase = { kind: 'open' };
          throw new AggregateError(failures, 'Could not remove staged files');
        }
        drafts.delete(id);
      },
    );
    draft.phase = { kind: 'closing', done };
    return done;
  }
  const removeDraft = (id: string, draft: Draft) =>
    discard(id, draft).catch((error) => ctx.logger.error('Could not remove staged uploads', error));

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, at] of retired) if (now - at > 600000) retired.delete(key);
    let present: ReadonlySet<string> | undefined;
    try {
      if (drafts.size) present = new Set(sessions.list().map(({ id }) => id));
    } catch (error) {
      ctx.logger.warn('Could not check draft targets', error);
    }
    for (const [id, draft] of drafts) {
      if (draft.phase.kind !== 'open') continue;
      const expired =
        now - draft.touched > 86400000 &&
        ![...draft.items.values()].some((item) => item.kind === 'receiving');
      const { sessionId } = draft.target;
      if (expired || (sessionId && present && !present.has(sessionId))) void removeDraft(id, draft);
    }
  }, 60000);
  sweep.unref();
  ctx.effect(() => async () => {
    clearInterval(sweep);
    await Promise.all([...drafts].map(([id, draft]) => removeDraft(id, draft)));
  });
  routes.raw('PUT', `${endpoint}/:item`, async (request) => {
    const owner = uploadClient(request);
    const { draft: id } = request.params;
    const itemId = validId(request.params.item);
    const meta = metadata(request);
    const draft = reserve(owner, id, meta);
    if (draft.items.has(itemId) || retired.has(retiredKey(owner, id, itemId)))
      throw new HttpError('conflict', 'Duplicate or removed file');
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal, ctx.fiber.signal]);
    async function receive() {
      let file: StagedFile | undefined;
      try {
        file = await storage.stage(addAbortSignal(signal, request.request), meta.size, signal);
        signal.throwIfAborted();
        check(draft.target);
        const image = file.imageType;
        if (!image && imageMimeType.test(meta.mimeType))
          throw new HttpError('invalid_input', 'Invalid image content: ' + meta.name);
        const result: Ready = {
          kind: 'ready',
          proof: uploadReceipt(owner),
          order: meta.order,
          itemId,
          staged: file,
          file: { name: meta.name, mimeType: image ?? meta.mimeType, id: file.id, size: file.size },
        };
        draft.items.set(itemId, result);
        draft.touched = Date.now();
        return receipt(result);
      } catch (error) {
        file?.[Symbol.dispose]();
        draft.items.delete(itemId);
        throw error;
      }
    }
    const done = receive();
    draft.items.set(itemId, { kind: 'receiving', abort, done });
    request.response.once('close', () => {
      if (request.response.writableFinished || draft.phase.kind !== 'open') return;
      retired.set(retiredKey(owner, id, itemId), Date.now());
      void remove(draft, itemId).catch((error) => ctx.logger.error(error));
    });
    return done;
  });

  routes.raw('POST', endpoint, async (request) => {
    const input = await request.body();
    if (!Check(editSchema, input)) throw new HttpError('invalid_input', 'A saved message is required');
    const owner = uploadClient(request);
    const draft = reserve(owner, request.params.draft, input);
    if (draft.items.size) throw new HttpError('conflict', 'Draft is not empty');
    return savedFiles(input.sessionId, input.sourceEntryId).map((file, order) => {
      const itemId = randomUUID();
      const value: Ready = { kind: 'ready', itemId, proof: uploadReceipt(owner), order, file };
      draft.items.set(itemId, value);
      return receipt(value);
    });
  });
  routes.raw('DELETE', `${endpoint}/:item`, async (request) => {
    const owner = uploadClient(request);
    const { draft: id } = request.params;
    const itemId = validId(request.params.item);
    const draft = owned(owner, id);
    retired.set(retiredKey(owner, id, itemId), Date.now());
    if (draft?.phase.kind === 'closing') await draft.phase.done;
    else if (draft) {
      requireOpen(draft);
      await remove(draft, itemId);
    }
    return { removed: true };
  });
  routes.raw('DELETE', endpoint, async (request) => {
    const owner = uploadClient(request);
    const id = request.params.draft;
    const draft = owned(owner, id);
    if (draft?.phase.kind === 'committing') throw new HttpError('conflict', 'Draft submission in progress');
    if (draft) await discard(id, draft);
    else retired.set(retiredKey(owner, id), Date.now());
    return { removed: true };
  });
  routes.raw('POST', `${endpoint}/keep-alive`, (request) => {
    const draft = owned(uploadClient(request), request.params.draft);
    if (!draft) throw new HttpError('not_found', 'Draft unavailable');
    requireOpen(draft);
    return { active: true };
  });

  function claim(reference: string, target: AttachmentTarget, draftId: string, request: RouteRequest) {
    const owner = uploadClient(request);
    const draft = owned(owner, draftId);
    if (!draft || !sameTarget(draft.target, target))
      throw new HttpError('forbidden', 'Unknown draft or target');
    requireOpen(draft);
    check(target);
    request.signal.throwIfAborted();
    const saved =
      target.sessionId && target.sourceEntryId
        ? new Set(savedFiles(target.sessionId, target.sourceEntryId).map(({ id }) => id))
        : undefined;
    const items = [...draft.items.values()]
      .map((item) => {
        if (item.kind !== 'ready') throw new HttpError('conflict', 'Unfinished draft');
        if (item.proof.client !== owner) throw new HttpError('forbidden', 'Upload belongs to another client');
        const { id, size, name } = item.file;
        if (!item.staged && (!saved?.has(id) || storage.stat(id)?.size !== size))
          throw new HttpError('invalid_input', 'Original file unavailable: ' + name);
        return item;
      })
      .sort((a, b) => a.order - b.order);
    const receipts = items.map(receipt);
    if (new Set(items.map(({ order }) => order)).size !== receipts.length)
      throw new HttpError('invalid_input', 'Duplicate file order');
    if (sha256(Buffer.from(manifest(receipts))) !== reference)
      throw new HttpError('conflict', 'Draft contents changed');
    const files = receipts.map(({ file }) => file);
    const names = files.map(({ name, id }) => '- ' + JSON.stringify(name) + ' — ' + id).join('\n');
    for (const item of items) item.staged?.publish();
    draft.phase = { kind: 'committing' };
    // Only the receipt follows this HTTP attempt. Published bytes are independent of the response.
    request.response.once('close', () => {
      if (draft.phase.kind !== 'committing') return;
      if (request.response.statusCode < 300) void removeDraft(draftId, draft);
      else draft.phase = { kind: 'open' };
    });
    return {
      key: contentKey,
      data: files,
      ...(files.length ? { label: files[0]!.name, text: 'Attachments (upload order):\n' + names } : {}),
      imageCount: files.filter(({ mimeType }) => imageMimeType.test(mimeType)).length,
    };
  }
  ctx.on('conversation/compose', (key, reference, { draftId, request, ...target }) =>
    key === contentKey ? claim(reference, target, draftId, request) : undefined,
  );
  ctx.effect(() =>
    sessions.registerResources({
      async drain(ids) {
        const removing = new Set(ids);
        await Promise.all(
          [...drafts].flatMap(([id, draft]) =>
            draft.target.sessionId && removing.has(draft.target.sessionId) ? [discard(id, draft)] : [],
          ),
        );
      },
    }),
  );
  ctx.on('workspaces/changed', () => {
    const active = new Set(workspaces.list().map(({ id }) => id));
    for (const [id, draft] of drafts) {
      const { workspaceId } = draft.target;
      if (draft.phase.kind === 'open' && workspaceId !== null && !active.has(workspaceId))
        void removeDraft(id, draft);
    }
  });
}

export default {
  inject: ['harnessRoutes', 'harnessSessions', 'harnessWorkspaces', 'harnessAttachments'],
  apply: mountDrafts,
} satisfies Plugin.Object;
