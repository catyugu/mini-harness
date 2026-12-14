// Document format and YAML AST editing adapted from deepseek-harness
// da0d9842537f4ce472691d53ad9467eaa5a0b0a8, packages/credentials/credentials-local/src/index.ts.
// See THIRD_PARTY_NOTICES.md.
import { readFileSync, lstatSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Document, isMap, isScalar, parseDocument } from 'yaml';
import { writeAtomic } from '@mini-harness/platform/json';
import { writableNode } from '@mini-harness/platform/yaml';

import type { CredentialPort, CredentialRecord } from './index.ts';

const refPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const recordPattern = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/;
const version = 1;

function recordKey(key: string) {
  if (!recordPattern.test(key)) throw new Error('Invalid credential record key');
  return key;
}

function mapping(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)
    throw new Error('Expected a credential mapping');
  return value as Record<string, unknown>;
}

function strings(value: unknown): Record<string, string> {
  const fields = mapping(value);
  for (const [key, item] of Object.entries(fields)) {
    if (!refPattern.test(key) || typeof item !== 'string' || !item)
      throw new Error('Invalid credential reference or value');
  }
  return fields as Record<string, string>;
}

function assertJson(value: unknown, seen = new Set<object>()): void {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return;
  if (
    value &&
    typeof value === 'object' &&
    !seen.has(value) &&
    (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)
  ) {
    seen.add(value);
    for (const item of Object.values(value)) assertJson(item, seen);
    seen.delete(value);
    return;
  }
  throw new Error('Credential payload must be a JSON value');
}

function parseRecord(value: unknown): CredentialRecord {
  const fields = mapping(value);
  if (fields.kind === 'api-key' && Object.keys(fields).every((key) => ['kind', 'key', 'env'].includes(key))) {
    const { key, env } = fields;
    if (key !== undefined && (typeof key !== 'string' || !key)) throw new Error('Invalid API key');
    return {
      kind: 'api-key',
      ...(key === undefined ? {} : { key }),
      ...(env === undefined ? {} : { env: strings(env) }),
    };
  }
  if (fields.kind === 'grant' && Object.keys(fields).every((key) => ['kind', 'payload'].includes(key))) {
    assertJson(fields.payload);
    return { kind: 'grant', payload: fields.payload };
  }
  throw new Error('Invalid credential record');
}

function decode(document: Document) {
  // YAML diagnostics may quote secret-bearing source lines. Only the error code leaves this module.
  const issue = document.errors[0] ?? document.warnings[0];
  if (issue) throw new Error('Invalid credential YAML: ' + issue.code);
  let value: unknown;
  try {
    value = document.toJS() ?? {};
  } catch {
    throw new Error('Invalid credential YAML');
  }
  const fields = mapping(value);
  if (Object.keys(fields).length && fields.version !== version)
    throw new Error('Unsupported credential document version');
  return {
    refs: new Map(Object.entries(strings(fields.refs ?? {}))),
    records: new Map(
      Object.entries(mapping(fields.records ?? {})).map(
        ([key, record]) => [recordKey(key), parseRecord(record)] as const,
      ),
    ),
  };
}

/** Owns the shared credential document, independently of declarative Profile configuration. */
export class CredentialDocument implements CredentialPort {
  private writes: Promise<void> = Promise.resolve();
  private snapshot: ReturnType<typeof decode>;
  private readonly listeners = new Set<(key: string) => void>();

  constructor(private readonly filename: string) {
    this.snapshot = this.load().data;
  }

  private load() {
    const info = lstatSync(this.filename, { throwIfNoEntry: false });
    if (
      info &&
      (!info.isFile() || info.nlink !== 1 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    )
      throw new Error('Credential document must be an owner-only regular file: ' + this.filename);
    const document = info
      ? parseDocument(readFileSync(this.filename, 'utf8'), { prettyErrors: false })
      : new Document({});
    return { document, data: decode(document) };
  }

  resolve(ref: string) {
    return this.snapshot.refs.get(ref) ?? process.env[ref];
  }

  records(scope: string): ReadonlyMap<string, CredentialRecord> {
    const prefix = scope + '/';
    return new Map(
      [...this.snapshot.records].flatMap(([key, record]) =>
        key.startsWith(prefix) ? [[key.slice(prefix.length), structuredClone(record)] as const] : [],
      ),
    );
  }

  read(key: string): CredentialRecord | undefined {
    return structuredClone(this.snapshot.records.get(recordKey(key)));
  }

  subscribe(listener: (key: string) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  modify(key: string, update: Parameters<CredentialPort['modify']>[1], signal?: AbortSignal) {
    const pending = this.writes.then(async () => {
      signal?.throwIfAborted();
      const next = await update(this.read(key));
      signal?.throwIfAborted();
      this.write(key, next);
      return this.read(key);
    });
    this.writes = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }

  idle() {
    return this.writes;
  }

  private write(key: string, record: CredentialRecord | undefined) {
    recordKey(key);
    const { document, data } = this.load();
    if (isDeepStrictEqual(data.records.get(key), record)) {
      this.snapshot = data;
      return;
    }
    if (!document.has('version')) document.set('version', version);
    const path = ['records', key];
    writableNode(document, path);
    if (record === undefined) {
      const map = document.get('records', true);
      if (isMap(map) && isScalar(map.items[0]?.key) && map.items[0].key.value === key)
        map.commentBefore = null;
      document.deleteIn(path);
    } else {
      if (document.get('records') == null) document.set('records', document.createNode({}));
      document.setIn(path, document.createNode(parseRecord(record), { aliasDuplicateObjects: false }));
    }
    const next = decode(document);
    writeAtomic(this.filename, document.toString());
    this.snapshot = next;
    for (const listener of this.listeners) listener(key);
  }
}
