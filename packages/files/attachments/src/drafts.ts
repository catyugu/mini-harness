import { randomUUID } from 'node:crypto';
import { addAbortSignal } from 'node:stream';
import type { StagedFile } from './index.ts';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { isUserRecord, transcriptMessage, type InputTarget } from '@mini-harness/conversation';
import type { WorkspacePort } from '@mini-harness/workspaces';
import type { Context, Plugin } from '@mini-harness/cordis';
import { sha256 } from '@mini-harness/platform/content-address';
import { HttpError, requestClient, type RouteRequest } from '@mini-harness/transport';
import { Check, Type, type Static } from '@mini-harness/transport/endpoint';
import { draftBase, contentKey, storedFiles, imageMimeType, type StoredFile } from './shared.ts';

const endpoint = `/api${draftBase}/:draft` as const;
const identity = Type.String({ pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' });
const entryId = Type.String({ pattern: '^[a-f0-9]{32}$' });
const targetSchema = Type.Object(
  {
    workspaceId: Type.Union([Type.String({ maxLength: 128 }), Type.Null()]),
    sessionId: Type.Optional(identity),
    sourceEntryId: Type.Optional(entryId),
  },
  { additionalProperties: false },
);
export type AttachmentTarget = Static<typeof targetSchema>;

const uploadSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 200, pattern: '^[^\\x00-\\x1f\\x7f/\\\\]+$' }),
    mimeType: Type.String({ maxLength: 200, pattern: '^[^\\x00-\\x1f\\x7f]*$' }),
    size: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
    order: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  },
  { additionalProperties: false },
);
interface Ready {
  kind: 'ready';
  order: number;
  file: StoredFile;
  staged?: StagedFile;
}
type UploadItem = { kind: 'receiving'; abort: AbortController; done: Promise<StoredFile> } | Ready;
/** A removed ID stays closed for this draft, even if a delayed PUT reaches the host. */
type Files = Map<string, UploadItem | null>;
interface Draft {
  target: AttachmentTarget;
  owner: string;
  items: Files;
  closing?: Promise<void>;
  messageId?: string;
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
function sameTarget(a: AttachmentTarget, b: AttachmentTarget) {
  return (
    a.sessionId === b.sessionId && a.workspaceId === b.workspaceId && a.sourceEntryId === b.sourceEntryId
  );
}
function mountDrafts(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/attachments/frontend/browser/input');
  const sessions = ctx.harnessSessions;
  const workspaces: WorkspacePort = ctx.harnessWorkspaces;
  const routes = ctx.harnessRoutes;
  const storage = ctx.harnessAttachments;
  const drafts = new Map<string, Draft>();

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

  function owned(client: string, id: string) {
    const draft = drafts.get(validId(id));
    if (draft && draft.owner !== client) throw new HttpError('forbidden', 'Draft belongs to another client');
    if (draft) draft.touched = Date.now();
    return draft;
  }
  function requestDraft(request: RouteRequest<typeof endpoint>) {
    return owned(requestClient(request.request.headers), request.params.draft);
  }
  function requireOpen(draft: Draft) {
    if (draft.closing) throw new HttpError('conflict', 'Draft is closing');
  }
  function openDraft(request: RouteRequest<typeof endpoint>) {
    const draft = requestDraft(request);
    if (!draft) throw new HttpError('not_found', 'Draft unavailable');
    requireOpen(draft);
    return draft;
  }
  async function remove(draft: Draft, itemId: string) {
    const item = draft.items.get(itemId);
    if (item?.kind === 'ready') item.staged?.[Symbol.dispose]();
    draft.items.set(itemId, null);
    if (item?.kind === 'receiving') {
      item.abort.abort();
      await Promise.allSettled([item.done]);
    }
  }
  function discard(id: string, draft: Draft) {
    if (draft.closing) return draft.closing;
    const done = Promise.allSettled([...draft.items.keys()].map((item) => remove(draft, item))).then(
      (results) => {
        const failures = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
        if (failures.length) {
          delete draft.closing;
          throw new AggregateError(failures, 'Could not remove staged files');
        }
        drafts.delete(id);
      },
    );
    return (draft.closing = done);
  }
  const removeDraft = (id: string, draft: Draft) =>
    discard(id, draft).catch((error) => ctx.logger.error('Could not remove staged uploads', error));

  const sweep = setInterval(() => {
    const now = Date.now();
    let present: ReadonlySet<string> | undefined;
    try {
      if (drafts.size) present = new Set(sessions.list().map(({ id }) => id));
    } catch (error) {
      ctx.logger.warn('Could not check draft targets', error);
    }
    for (const [id, draft] of drafts) {
      if (draft.closing) continue;
      const expired =
        now - draft.touched > 86400000 &&
        ![...draft.items.values()].some((item) => item?.kind === 'receiving');
      const { sessionId } = draft.target;
      if (expired || (sessionId && present && !present.has(sessionId))) void removeDraft(id, draft);
    }
  }, 60000);
  sweep.unref();
  ctx.effect(() => async () => {
    clearInterval(sweep);
    await Promise.all([...drafts].map(([id, draft]) => removeDraft(id, draft)));
  });
  routes.raw('POST', endpoint, async (request) => {
    const target = await request.body();
    if (!Check(targetSchema, target)) throw new HttpError('invalid_input', 'Invalid draft target');
    check(target);
    const { draft: id } = request.params;
    const owner = requestClient(request.request.headers);
    const previous = owned(owner, id);
    if (previous) {
      requireOpen(previous);
      if (!sameTarget(previous.target, target)) throw new HttpError('forbidden', 'Draft target changed');
      return [...previous.items].flatMap(([itemId, item]) =>
        item?.kind === 'ready' && !item.staged ? [{ itemId, file: item.file }] : [],
      );
    }
    const items: Files = new Map();
    const files = target.sourceEntryId
      ? savedFiles(target.sessionId!, target.sourceEntryId).map((file, order) => {
          const itemId = randomUUID();
          items.set(itemId, { kind: 'ready', order, file });
          return { itemId, file };
        })
      : [];
    drafts.set(id, { target, owner, items, touched: Date.now() });
    return files;
  });

  routes.raw('PUT', `${endpoint}/:item`, async (request) => {
    const draft = openDraft(request);
    const itemId = validId(request.params.item);
    const meta = metadata(request);
    if (draft.items.has(itemId)) throw new HttpError('conflict', 'Duplicate or removed file');
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal]);
    const receive = async () => {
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
          order: meta.order,
          staged: file,
          file: { name: meta.name, mimeType: image ?? meta.mimeType, id: file.id, size: file.size },
        };
        draft.items.set(itemId, result);
        draft.touched = Date.now();
        return result.file;
      } catch (error) {
        file?.[Symbol.dispose]();
        draft.items.set(itemId, null);
        throw error;
      }
    };
    const done = receive();
    draft.items.set(itemId, { kind: 'receiving', abort, done });
    request.response.once('close', () => {
      if (request.response.writableFinished || draft.closing) return;
      void remove(draft, itemId).catch((error) => ctx.logger.error(error));
    });
    return done;
  });

  routes.raw('DELETE', `${endpoint}/:item`, async (request) => {
    const draft = requestDraft(request);
    const itemId = validId(request.params.item);
    if (draft?.closing) await draft.closing;
    else if (draft) await remove(draft, itemId);
    return { removed: true };
  });
  routes.raw('DELETE', endpoint, async (request) => {
    const draft = requestDraft(request);
    if (draft) await discard(request.params.draft, draft);
    return { removed: true };
  });
  function manifest(draft: Draft) {
    const items = [...draft.items]
      .flatMap(([key, item]) => {
        if (!item) return [];
        if (item.kind !== 'ready') throw new HttpError('conflict', 'Unfinished draft');
        return [{ key, ...item }];
      })
      .sort((a, b) => a.order - b.order);
    if (items.some((item, i) => items[i - 1]?.order === item.order))
      throw new HttpError('invalid_input', 'Duplicate file order');
    const reference = sha256(Buffer.from(JSON.stringify(items.map(({ key, file }) => [key, file]))));
    return { items, reference };
  }

  routes.raw('GET', endpoint, (request) => ({
    reference: request.params.draft + ':' + manifest(openDraft(request)).reference,
  }));

  function claim(reference: string, target: InputTarget) {
    const { client, messageId } = target;
    const [draftId = '', digest] = reference.split(':', 2);
    const draft = owned(client, draftId);
    if (!draft || !sameTarget(draft.target, target))
      throw new HttpError('forbidden', 'Unknown draft or target');
    requireOpen(draft);
    if (draft.messageId !== undefined && draft.messageId !== messageId)
      throw new HttpError('conflict', 'Draft belongs to another submission');
    check(target);
    const { items, reference: current } = manifest(draft);
    if (current !== digest || reference !== draftId + ':' + digest)
      throw new HttpError('conflict', 'Draft contents changed');
    for (const { file, staged } of items) {
      if (!staged && storage.stat(file.id)?.size !== file.size)
        throw new HttpError('unavailable', 'Original file unavailable: ' + file.name);
    }
    const files = items.map(({ file }) => file);
    const names = files.map(({ name, id }) => '- ' + JSON.stringify(name) + ' — ' + id).join('\n');
    for (const item of items) item.staged?.publish();
    draft.messageId = messageId;
    return {
      key: contentKey,
      data: files,
      ...(files.length ? { label: files[0]!.name, text: 'Attachments (upload order):\n' + names } : {}),
      imageCount: files.filter(({ mimeType }) => imageMimeType.test(mimeType)).length,
    };
  }
  ctx.on('conversation/compose', (key, reference, target) =>
    key === contentKey ? claim(reference, target) : undefined,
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
      if (!draft.closing && workspaceId !== null && !active.has(workspaceId)) void removeDraft(id, draft);
    }
  });
}

export default {
  inject: ['harnessRoutes', 'harnessSessions', 'harnessWorkspaces', 'harnessAttachments'],
  apply: mountDrafts,
} satisfies Plugin.Object;
