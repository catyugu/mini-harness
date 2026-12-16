import { randomBytes, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { addAbortSignal } from 'node:stream';
import type { Context, Plugin } from '@mini-harness/cordis';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { sha256, type ContentFile } from '@mini-harness/platform/content-address';
import { detectImageMimeType } from '@mini-harness/platform/media';
import { HttpError, type RouteRequest } from '@mini-harness/transport';
import { Check, Type } from '@mini-harness/transport/endpoint';
import {
  isUserRecord,
  transcriptMessage,
  type InputTarget,
  type InputContribution,
} from '@mini-harness/conversation';
import type { ImagePart } from '@mini-harness/llm';
import type { Sessions } from '@mini-harness/sessions';
import type { WorkspacePort } from '@mini-harness/workspaces';
import { contentKey, storedFiles, manifest, imageMimeType, type StoredFile, type Receipt } from '../index.ts';
import { openStorage } from './storage.ts';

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
type Target = Pick<InputTarget, 'workspaceId' | 'sessionId' | 'sourceEntryId'>;
type StagedFile = { file: ContentFile; refs: number };
type UploadItem =
  | { kind: 'receiving'; abort: AbortController; done: Promise<Receipt> }
  | { kind: 'ready'; order: number; receipt: Receipt; staged?: StagedFile };
interface Draft {
  target: Target;
  owner: string;
  items: Map<string, UploadItem>;
  files: Map<string, StagedFile>;
  phase: { kind: 'open' | 'committing' } | { kind: 'closing'; done: Promise<void> };
  touched: number;
}

function caller({ request }: RouteRequest) {
  const key = request.headers['x-mini-harness-client-key'];
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
    throw new HttpError('forbidden', 'A private client key is required');
  return sha256(Buffer.from(JSON.stringify([request.headers.authorization, key])));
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
function receipt(itemId: string, file: StoredFile): Receipt {
  return { itemId, receipt: randomBytes(24).toString('hex'), file };
}
function sameTarget(a: Target, b: Target) {
  return (
    a.sessionId === b.sessionId && a.workspaceId === b.workspaceId && a.sourceEntryId === b.sourceEntryId
  );
}
function retiredKey(owner: string, draft: string, item?: string) {
  return [owner, draft, item].join(':');
}

function setup(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/file-upload/frontend/browser');
  const routes = ctx.harnessRoutes;
  const sessions: Sessions = ctx.harnessSessions;
  const workspaces: WorkspacePort = ctx.harnessWorkspaces;
  const storage = openStorage(ctx.harnessState.paths.home);
  const drafts = new Map<string, Draft>();
  const retired = new Map<string, number>();

  function checkTarget(target: Target) {
    if (target.sessionId) {
      if (sessions.assertAvailable(target.sessionId).workspaceId !== target.workspaceId)
        throw new HttpError('forbidden', 'Wrong conversation workspace');
    } else if (!target.workspaceId || target.sourceEntryId) {
      throw new HttpError('invalid_input', 'A workspace is required');
    }
    using _workspace = target.workspaceId === null ? undefined : workspaces.retain(target.workspaceId);
  }
  function owned(owner: string, id: string) {
    const draft = drafts.get(validId(id));
    if (draft) {
      if (draft.owner !== owner) throw new HttpError('forbidden', 'Draft belongs to another client');
      draft.touched = Date.now();
    }
    return draft;
  }
  function reserve(owner: string, id: string, target: Target) {
    const previous = owned(owner, id);
    if (retired.has(retiredKey(owner, id))) throw new HttpError('conflict', 'Closed draft');
    checkTarget(target);
    if (previous) {
      requireOpen(previous);
      if (!sameTarget(previous.target, target)) throw new HttpError('forbidden', 'Draft target changed');
      return previous;
    }
    const { workspaceId, sessionId, sourceEntryId } = target;
    const draft: Draft = {
      target: {
        workspaceId,
        ...(sessionId ? { sessionId } : {}),
        ...(sourceEntryId ? { sourceEntryId } : {}),
      },
      owner,
      items: new Map(),
      files: new Map(),
      phase: { kind: 'open' },
      touched: Date.now(),
    };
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
    const staged = item.staged;
    if (staged) {
      if (staged.refs === 1) {
        rmSync(staged.file.path, { force: true });
        draft.files.delete(staged.file.id);
      }
      staged.refs--;
    }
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
    for (const [id, draft] of drafts) {
      if (draft.phase.kind !== 'open') continue;
      const expired =
        now - draft.touched > 86400000 &&
        ![...draft.items.values()].some((item) => item.kind === 'receiving');
      if (expired) void removeDraft(id, draft);
    }
  }, 60000);
  sweep.unref();
  ctx.on('workspaces/changed', () => {
    const active = new Set(workspaces.list().map(({ id }) => id));
    for (const [id, draft] of drafts) {
      const { workspaceId } = draft.target;
      if (draft.phase.kind === 'open' && workspaceId !== null && !active.has(workspaceId))
        void removeDraft(id, draft);
    }
  });
  ctx.effect(() => async () => {
    clearInterval(sweep);
    try {
      await Promise.all([...drafts].map(([id, draft]) => removeDraft(id, draft)));
    } finally {
      storage.close();
    }
  });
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

  routes.raw('PUT', '/api/uploads/:draft/:item', async (request) => {
    const owner = caller(request);
    const { draft: id } = request.params;
    const itemId = validId(request.params.item);
    const meta = metadata(request);
    const draft = reserve(owner, id, meta);
    if (draft.items.has(itemId) || retired.has(retiredKey(owner, id, itemId)))
      throw new HttpError('conflict', 'Duplicate or removed file');
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal, ctx.fiber.signal]);
    async function receive() {
      let file: ContentFile | undefined;
      try {
        file = await storage.write(addAbortSignal(signal, request.request), meta.size, signal);
        signal.throwIfAborted();
        checkTarget(draft.target);
        const image = detectImageMimeType(file.prefix);
        if (!image && imageMimeType.test(meta.mimeType))
          throw new HttpError('invalid_input', 'Invalid image content: ' + meta.name);
        const result = receipt(itemId, {
          name: meta.name,
          mimeType: image ?? meta.mimeType,
          id: file.id,
          size: file.size,
        });
        let staged = draft.files.get(file.id);
        if (staged) rmSync(file.path);
        else {
          staged = { file, refs: 0 };
          draft.files.set(file.id, staged);
        }
        staged.refs++;
        draft.items.set(itemId, { kind: 'ready', order: meta.order, receipt: result, staged });
        draft.touched = Date.now();
        return result;
      } catch (error) {
        if (file) rmSync(file.path, { force: true });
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

  routes.raw('POST', '/api/uploads/:draft', async (request) => {
    const input = await request.body();
    if (!Check(editSchema, input)) throw new HttpError('invalid_input', 'A saved message is required');
    const saved = sessions.entry(input.sessionId, input.sourceEntryId);
    const record = saved && transcriptMessage(saved);
    if (!isUserRecord(record)) throw new HttpError('invalid_input', 'User message not found');
    const files = storedFiles(record.presentation);
    const draft = reserve(caller(request), request.params.draft, input);
    if (draft.items.size) throw new HttpError('conflict', 'Draft is not empty');
    return files.map((file, order) => {
      const value = receipt(randomUUID(), file);
      draft.items.set(value.itemId, { kind: 'ready', order, receipt: value });
      return value;
    });
  });
  routes.raw('DELETE', '/api/uploads/:draft/:item', async (request) => {
    const owner = caller(request);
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
  routes.raw('DELETE', '/api/uploads/:draft', async (request) => {
    const owner = caller(request);
    const id = request.params.draft;
    const draft = owned(owner, id);
    if (draft?.phase.kind === 'committing') throw new HttpError('conflict', 'Draft submission in progress');
    if (draft) await discard(id, draft);
    else retired.set(retiredKey(owner, id), Date.now());
    return { removed: true };
  });
  routes.raw('POST', '/api/uploads/:draft/keep-alive', (request) => {
    const draft = owned(caller(request), request.params.draft);
    if (!draft) throw new HttpError('not_found', 'Draft unavailable');
    requireOpen(draft);
    return { active: true };
  });

  function claim(reference: string, target: InputTarget): InputContribution {
    const draft = owned(caller(target.request), target.draftId);
    if (!draft || !sameTarget(draft.target, target))
      throw new HttpError('forbidden', 'Unknown draft or target');
    requireOpen(draft);
    checkTarget(target);
    const items = [...draft.items.values()]
      .map((item) => {
        if (item.kind !== 'ready') throw new HttpError('conflict', 'Unfinished draft');
        const { id, size, name } = item.receipt.file;
        if (!item.staged && (!target.sessionId || sessions.attachmentSize(target.sessionId, id) !== size))
          throw new HttpError('invalid_input', 'Original file unavailable: ' + name);
        return item;
      })
      .sort((a, b) => a.order - b.order);
    const receipts = items.map(({ receipt }) => receipt);
    if (new Set(items.map(({ order }) => order)).size !== receipts.length)
      throw new HttpError('invalid_input', 'Duplicate file order');
    if (sha256(Buffer.from(manifest(receipts))) !== reference)
      throw new HttpError('conflict', 'Draft contents changed');
    const files = receipts.map(({ file }) => file);
    const names = files.map(({ name, id }) => '- ' + JSON.stringify(name) + ' — ' + id).join('\n');
    draft.phase = { kind: 'committing' };
    return {
      key: contentKey,
      data: files,
      ...(files.length ? { label: files[0]!.name, text: 'Attachments (upload order):\n' + names } : {}),
      imageCount: files.filter(({ mimeType }) => imageMimeType.test(mimeType)).length,
      originals: [...draft.files.values()].map(({ file }) => file),
      resources: [...new Set(files.map(({ id }) => id))],
      settle(accepted) {
        if (accepted) void removeDraft(target.draftId, draft);
        else draft.phase = { kind: 'open' };
      },
    };
  }
  ctx.on('conversation/compose', (key, reference, target) =>
    key === contentKey ? claim(reference, target) : undefined,
  );
  ctx.on('runs/prepare-request', (request, { sessionId }) => {
    const directory = sessions.localAttachmentDirectory(sessionId);
    if (!directory) return;
    const location =
      'Original uploads are stored in ' +
      JSON.stringify(directory) +
      '. Each indexed hash is the filename. Use ordinary filesystem paths. Do not modify original uploads.';
    return { ...request, systemPrompt: [request.systemPrompt, location].filter(Boolean).join('\n\n') };
  });
  ctx.on('runs/prepare-input', (content, { sessionId, original, signal }) => {
    const images: ImagePart[] = [];
    for (const file of storedFiles(original)) {
      if (!imageMimeType.test(file.mimeType)) continue;
      signal.throwIfAborted();
      const bytes = sessions.readAttachment(sessionId, file.id);
      if (!bytes) throw new HttpError('invalid_input', 'Missing image: ' + file.name);
      images.push({ type: 'image', mimeType: file.mimeType, data: bytes.toString('base64') });
    }
    if (images.length) return [...content, ...images];
  });
}

export default {
  inject: ['harnessRoutes', 'harnessSessions', 'harnessWorkspaces', 'harnessState'],
  apply: setup,
} satisfies Plugin.Object;
