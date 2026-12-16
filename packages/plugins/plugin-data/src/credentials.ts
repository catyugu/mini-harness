// Document format and YAML AST editing adapted from deepseek-harness
// da0d9842537f4ce472691d53ad9467eaa5a0b0a8, packages/credentials/credentials-local/src/index.ts.
// See THIRD_PARTY_NOTICES.md.
import { basename, dirname } from 'node:path';
import { watch, readFileSync, lstatSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Document, isMap, isScalar, parseDocument } from 'yaml';
import { DomainError } from '@mini-harness/platform/errors';
import { tryLease, acquireLease } from '@mini-harness/platform/lease';
import { sha256 } from '@mini-harness/platform/content-address';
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
  private readonly writes = new Map<string, Promise<void>>();
  private snapshot: ReturnType<typeof decode>;
  private revision = '';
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

  private refresh() {
    const stat = lstatSync(this.filename, { bigint: true, throwIfNoEntry: false });
    const revision = stat ? [stat.ino, stat.ctimeNs, stat.size].join(':') : 'absent';
    if (revision !== this.revision) {
      const next = this.load().data;
      this.revision = revision;
      this.publish(next);
    }
    return this.snapshot;
  }

  watch(report: (error: unknown) => void) {
    const watcher = watch(dirname(this.filename), { persistent: false }, (_, name) => {
      if (name && name !== basename(this.filename)) return;
      try {
        this.refresh();
      } catch (error) {
        report(error);
      }
    });
    watcher.on('error', report);
    return () => watcher.close();
  }

  private publish(next: typeof this.snapshot) {
    const previous = this.snapshot;
    this.snapshot = next;
    for (const key of new Set([...previous.records.keys(), ...next.records.keys()])) {
      if (!isDeepStrictEqual(previous.records.get(key), next.records.get(key)))
        for (const listener of this.listeners) listener(key);
    }
  }

  resolve(ref: string) {
    return this.refresh().refs.get(ref) ?? process.env[ref];
  }

  records(scope: string): ReadonlyMap<string, CredentialRecord> {
    const prefix = scope + '/';
    return new Map(
      [...this.refresh().records].flatMap(([key, record]) =>
        key.startsWith(prefix) ? [[key.slice(prefix.length), structuredClone(record)] as const] : [],
      ),
    );
  }

  read(key: string): CredentialRecord | undefined {
    return structuredClone(this.refresh().records.get(recordKey(key)));
  }

  subscribe(listener: (key: string) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  modify(key: string, update: Parameters<CredentialPort['modify']>[1], signal?: AbortSignal) {
    const pending = (this.writes.get(key) ?? Promise.resolve()).then(async () => {
      signal?.throwIfAborted();
      // A rotating grant must not be spent twice. Never hold the document lease across network I/O.
      using claim = tryLease(this.filename + '.' + sha256(Buffer.from(recordKey(key))) + '.lock');
      if (!claim) throw new DomainError('conflict', 'Credential is being updated by another instance');
      const before = this.read(key);
      const next = await update(structuredClone(before));
      signal?.throwIfAborted();
      let saved;
      {
        using lease = await acquireLease(this.filename + '.lock', 2000, signal);
        if (!lease) throw new DomainError('conflict', 'Credential storage is busy; retry the change');
        signal?.throwIfAborted();
        saved = this.write(key, before, next);
      }
      this.publish(saved);
      return structuredClone(this.snapshot.records.get(key));
    });
    const release = () => {
      if (this.writes.get(key) === done) this.writes.delete(key);
    };
    const done: Promise<void> = pending.then(release, release);
    this.writes.set(key, done);
    return pending;
  }

  async idle() {
    await Promise.all(this.writes.values());
  }

  private write(key: string, before: CredentialRecord | undefined, record: CredentialRecord | undefined) {
    const { document, data } = this.load();
    const current = data.records.get(key);
    if (isDeepStrictEqual(current, record)) return data;
    if (!isDeepStrictEqual(current, before))
      throw new DomainError('conflict', 'Credential changed during refresh; reload before saving');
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
    return next;
  }
}
