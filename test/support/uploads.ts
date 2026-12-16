import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { sha256 } from '@mini-harness/platform/content-address';
import type { InputContribution } from '@mini-harness/conversation';
import type { Context } from '@mini-harness/cordis';

export interface UploadFixtureFile {
  name: string;
  mimeType: string;
  bytes: Buffer;
}
export interface UploadReceipt {
  itemId: string;
  receipt: string;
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
  return {
    credential,
    path,
    request(path: string, init: RequestInit = {}) {
      return fetch(base + '/api' + path, { ...init, headers: { ...credential, ...init.headers } });
    },
    fileHeaders(
      { name, mimeType, size }: { name: string; mimeType: string; size: number },
      target: UploadTarget,
      order: number,
    ) {
      return {
        ...credential,
        'Content-Type': 'application/octet-stream',
        'X-Mini-Harness-Upload': encodeURIComponent(
          JSON.stringify({ ...target, name, mimeType, size, order }),
        ),
      };
    },
    async put(
      draftId: string,
      target: UploadTarget,
      file: UploadFixtureFile,
      order: number,
      item = randomUUID(),
    ) {
      const { name, mimeType, bytes } = file;
      const response = await this.request(path(draftId, item), {
        method: 'PUT',
        headers: this.fileHeaders({ name, mimeType, size: bytes.length }, target, order),
        body: new Uint8Array(bytes),
      });
      const result: UploadReceipt = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      assert.equal(result.itemId, item);
      assert.equal(result.file.id, sha256(bytes));
      return result;
    },
    async attach(target: UploadTarget, files: UploadFixtureFile[], draftId = randomUUID()) {
      const receipts = await Promise.all(files.map((file, order) => this.put(draftId, target, file, order)));
      return { receipts, ...uploadSelection(draftId, receipts) };
    },
  };
}
export function uploadSelection(draftId: string, list: readonly UploadReceipt[]) {
  return {
    draftId,
    references: { attachments: sha256(Buffer.from(JSON.stringify(list.map(({ receipt }) => receipt)))) },
  };
}

export function draftSizes(home: string) {
  const sizes: number[] = [];
  for (const root of ['.uploads', 'attachments']) {
    const entries = readdirSync(join(home, root), { recursive: true, withFileTypes: true });
    const held = new Set(entries.filter((e) => e.name.startsWith('d.')).map((e) => e.parentPath));
    for (const { name, parentPath } of entries) {
      if (name.length !== 36 || (root === 'attachments' && !held.has(parentPath))) continue;
      const stat = statSync(join(parentPath, name), { throwIfNoEntry: false });
      if (stat?.isFile()) sizes.push(stat.size);
    }
  }
  return sizes;
}

/** Native immutable originals for direct feature tests which do not exercise the HTTP protocol. */
export function stageFile(ctx: Context, bytes: Buffer) {
  return ctx.harnessAttachments.stage(Readable.from([bytes]), bytes.length, new AbortController().signal);
}

export async function stagedInput(ctx: Context, files: UploadFixtureFile[]) {
  const resources = await Promise.all(files.map(({ bytes }) => stageFile(ctx, bytes)));
  const data = files.map(({ name, mimeType, bytes }, i) => ({
    name,
    mimeType,
    id: resources[i]!.id,
    size: bytes.length,
  }));
  return {
    key: 'attachments',
    data,
    resources,
    imageCount: data.filter(({ mimeType }) => mimeType.startsWith('image/')).length,
    ...(data[0] ? { label: data[0].name, text: data.map(({ name }) => name).join('\n') } : {}),
  } satisfies InputContribution;
}
