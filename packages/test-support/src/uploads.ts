import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { sha256 } from '@mini-harness/content-digest';
import type { InputPart } from '@mini-harness/input/shared';
import type { Context } from '@mini-harness/cordis';

export interface UploadFixtureFile {
  name: string;
  mimeType: string;
  bytes: Buffer;
}
export interface UploadReceipt {
  itemId: string;
  file: { id: string; size: number; mimeType: string; name: string };
}
export interface UploadTarget {
  workspaceId: string | null;
  sessionId?: string;
  sourceEntryId?: string;
}

export function uploadClient(
  { base, headers }: { base: string; headers: Record<string, string> },
  owner = randomBytes(32).toString('hex'),
) {
  const credential = { ...headers, 'X-Mini-Harness-Client-Key': owner };
  const path = (draft: string, item?: string) => '/attachment-drafts/' + draft + (item ? '/' + item : '');
  const request = (url: string, init: RequestInit = {}) =>
    fetch(base + '/api' + url, { ...init, headers: { ...credential, ...init.headers } });
  function fileHeaders(
    { name, mimeType, size }: { name: string; mimeType: string; size: number },
    order: number,
  ) {
    return {
      ...credential,
      'Content-Type': 'application/octet-stream',
      'X-Mini-Harness-Upload': encodeURIComponent(JSON.stringify({ name, mimeType, size, order })),
    };
  }
  async function open(draftId: string, target: UploadTarget) {
    const draft = await request(path(draftId), { method: 'POST', body: JSON.stringify(target) });
    assert.equal(draft.status, 200, await draft.text());
  }
  async function put(
    draftId: string,
    { name, mimeType, bytes }: UploadFixtureFile,
    order: number,
    item: string = randomUUID(),
  ) {
    const response = await request(path(draftId, item), {
      method: 'PUT',
      headers: fileHeaders({ name, mimeType, size: bytes.length }, order),
      body: new Uint8Array(bytes),
    });
    const file: UploadReceipt['file'] = await response.json();
    assert.equal(response.status, 200, JSON.stringify(file));
    assert.equal(file.id, sha256(bytes));
    return { itemId: item, file };
  }
  async function reference(draftId: string) {
    const response = await request(path(draftId));
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return { references: { attachments: result.reference as string } };
  }
  return {
    credential,
    path,
    request,
    fileHeaders,
    reference,
    async put(draftId: string, target: UploadTarget, file: UploadFixtureFile, order: number, item?: string) {
      await open(draftId, target);
      return put(draftId, file, order, item);
    },
    async attach(target: UploadTarget, files: UploadFixtureFile[], draftId = randomUUID()) {
      await open(draftId, target);
      await Promise.all(files.map((file, order) => put(draftId, file, order)));
      return reference(draftId);
    },
  };
}

/** Native immutable originals for direct feature tests which do not exercise the HTTP protocol. */
export function saveFile(ctx: Context, bytes: Buffer) {
  return ctx.harnessAttachments.save(Readable.from([bytes]), bytes.length, new AbortController().signal);
}

export async function savedInput(ctx: Context, files: UploadFixtureFile[]) {
  const data = await Promise.all(
    files.map(async ({ name, mimeType, bytes }) => {
      const file = await saveFile(ctx, bytes);
      return { name, mimeType, id: file.id, size: bytes.length };
    }),
  );
  return {
    key: 'attachments',
    data,
    imageCount: data.filter(({ mimeType }) => mimeType.startsWith('image/')).length,
    ...(data[0] ? { label: data[0].name } : {}),
  } satisfies InputPart;
}
